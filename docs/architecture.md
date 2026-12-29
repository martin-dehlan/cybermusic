# Architecture

Cybermusic v2: a free DAW-style tool for making songs together, with publishing to web3
(Base Sepolia, testnet only) as the twist. Plan and milestones: issue #1.

## Runtime

| Layer | Choice |
|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript, Tailwind 4 |
| Hosting | Cloudflare Workers Free on `*.workers.dev` via the OpenNext adapter (`@opennextjs/cloudflare`, #2). Preview Worker `cybermusic-preview` |
| Data | Cloudflare D1 in production, SQLite (better-sqlite3) locally and in tests |
| Auth | Auth.js v5 (`next-auth` pinned exactly), JWT sessions backed by a D1 session registry. Wallet (SIWE), Google, GitHub and email one-time code |
| Audio files | IPFS via Pinata Free, uploaded straight from the browser with signed URLs (`docs/storage.md`) |
| Web3 | ERC-1155 contract on Base Sepolia (`contracts/`, Hardhat), minting only. `MINT_CHAIN` in `src/features/web3/config/wagmi.ts` is the only network the app sends on; adding mainnet is an owner decision (#140) |

Collaboration lives off-chain (D1). Only minting touches the chain, and a wallet is never
needed for anything else.

## Code layout

```
src/
  app/                 routes only: pages, layouts, route handlers (thin: parse, auth, call, respond)
  features/<feature>/  one folder per lane: components/, hooks/, schemas.ts, server logic
    auth/              useAuth (session state for the UI; no wallet code)
    songs/             songs and tracks: list, dialogs, API client, filters
    daw/               the editor: transport, timeline, mixer, effects, recording, export
      engine/          framework-free AudioEngine on Tone.js (transport, tempo, clips); React via hooks/useAudioEngine
    slot-machine/      instrument picker and matching
    social/            comments, notifications
    moderation/        reports of songs, tracks and comments, legal notices (/notice), the admin page (/admin) and its log
    storage/           uploads (IPFS)
    legal/             terms, privacy policy, Impressum (docs/legal/terms-and-privacy.md)
    web3/              wallet config, SIWE signing, contract hooks, mint UI; lazy.tsx = the only entry to wallet UI (eslint-enforced)
  lib/                 shared platform; never imports from features/
    auth/              Auth.js config, SIWE verification, OAuth/wallet identities
    db.ts              Db interface + D1 and SQLite adapters
    migrate-sqlite.ts  local migration runner (same history table as wrangler)
    api-auth.ts        requireUserId(): the session is the only source of identity
    cf-env.ts          Worker bindings via OpenNext (null on Node: dev, build, tests)
    sentry.ts          server error reporting: logs to Workers logs (no Sentry SDK on the server)
    api-error.ts, api-validate.ts, rate-limit.ts, schemas.ts (shared primitives)
    licence.ts         licence wording and NFT licence metadata (docs/legal/licence-model.md)
    testing/           test helpers (in-memory Db)
  components/          app shell (Navbar) and shared UI primitives (ui/)
  types/               shared domain types and constants (INSTRUMENTS)
db/migrations/         <YYYYMMDDHHMM>_<name>.sql, applied in name order
contracts/             Hardhat project (own package.json)
e2e/                   Playwright specs; e2e/auth.ts mints test-only session cookies (and registers their `sid`)
docs/                  this folder
```

Dependency direction: `app → features → lib`. A feature may import another feature's
public hooks or components when it must (e.g. many use `features/auth/hooks/useAuth`), but
never its server internals. One exception: storage's release API (`features/storage/server/unpin`
and `getPinataOrNull` in `pinata`) is public to server code that deletes content (songs, the
account deletion in `features/account`, takedowns in `features/moderation`), because `docs/storage.md` makes every
delete go through it. `lib` imports nothing from `features` or `app`.

## Reports

`POST /api/reports` (M6.3) stores a signed-in user's report of a song, track or comment in
`reports`: one per user and target (a repeat answers 200 and changes nothing), and at most 10
new ones per user and hour, counted in D1. A track report keeps the audio URL it was about, so
replaced audio can be told apart and reported again. A report outlives its target. Deleting the
reporter's account removes their id and their words from it, not the report.

## Moderation

`/admin` (M6.4) lists open reports, what is taken down, and the log. The page is a static shell
and no boundary: `/api/admin/moderation` is. Three checks, each enough alone to keep a normal
user out:

1. `requireAdmin()` in the route, before the input is even parsed.
2. Every list query carries its own "is this user an admin" condition, so it returns no rows
   for anyone else.
3. Triggers in `202612271110_moderation.sql` (D1 has no row level security): only an admin's id
   can write to `moderation_actions`, that log cannot be changed or deleted, and `takedowns` and
   `reports.action_id` only follow from the log.

Decisions: **take down** (hidden for everyone, the uploader included, and reversible), **delete
files** (unpins; cannot be undone; refused for songs that may be minted), **restore**, **dismiss**
(closes the reports the admin saw). A song takes its tracks and comments with it. The uploader
gets a notification with the reason for a takedown and for a restore, never the reporter or the
admin's note. The log holds ids and decisions, no content; an admin who deletes their account
leaves their entries without an id.

**Public code reads `visible_songs`, `visible_tracks` and `visible_comments`, never the tables**,
or taken-down content shows up again. `src/features/moderation/visible.test.ts` fails on a query
in `src/app` that does. Known gap: a fork copies the name and cover and records no parent, so it
stays up when the original is taken down.

## Legal notices and statements of reasons

`/notice` (M6.5) takes notices of illegal content from anyone, with or without an account.
`POST /api/notices` is an open door, so: same origin and JSON only, 32 KB read at most, a strict
schema, 5 notices per IP and hour and 200 per day from everyone, both counted in D1 (the IP as a
keyed hash). A notice takes nothing down and is shown to admins only, as plain text; the link in
it is never clickable. Admins get a notification in the app, one until they read it. The form sends
no mail: the address is not verified. An admin answers by hand from the contact address and closes
the notice, or closes it as spam without an answer; a trigger lets only admins do that, once. Open
notices about a child come first.

A takedown needs a ground (law or rules), which one, why, and whether someone reported it. `moderate()` stores that in
`statements` in the same batch, and the uploader reads it on `/statements`: their own only, by
session. The legal wording is in `src/features/moderation/legal.ts`, with the questions for a
lawyer in `docs/legal/notice-and-action.md`.

## Terms, privacy policy and Impressum

`/terms`, `/privacy` and `/impressum` (M6.6) are static pages, linked in the footer. The Impressum's
name and address are personal data and never in git: `GET /api/impressum` reads `IMPRESSUM_NAME` and
`IMPRESSUM_ADDRESS` per request and answers 503 in production while one is missing. Whoever changes
what is stored, for how long or by whom also changes `/privacy`. Questions for a lawyer:
`docs/legal/terms-and-privacy.md`.

## Server bundle and CPU (Workers Free)

Measured in the M0.1 spike (#2): prerendered pages cost 2–7 ms CPU, warm API routes 5–20 ms,
a server-rendered dynamic page 20–40 ms, cold starts 150–480 ms; Free allows 10 ms per request
with some per-isolate flexibility. So:
- Wallet UI (wagmi, RainbowKit, WalletConnect, MetaMask SDK) renders in the browser only, through
  `features/web3/lazy.tsx`. Putting it back on the server cost ~4 MB of bundle.
- No server-side Sentry (`@sentry/nextjs` targets Node); errors go to Workers logs.
- Pages should be prerendered shells that fetch on the client; avoid per-request server rendering.
  A page with an id in its URL is one static page plus a rewrite in `next.config.ts`
  (`/profile/:id` → `/profile`) that reads the id from the URL in the browser.

## Identity

The Auth.js session is the only identity. `requireUserId()` takes no request: no header,
query or body can name a user. Wallet sign-in is SIWE with stateless HMAC nonces that are
single use; OAuth accounts map to one app user through `user_identities`. Details:
`src/lib/auth/`.

A wallet can be linked to an existing account (SIWE proof for `link-wallet`) and unlinked
again from the own profile. Unlinking is refused while the wallet is the account's only way
to sign in (`hasNonWalletSignIn`: an OAuth or email identity). After unlinking, signing
in with that wallet creates a new, separate account; accounts are never merged. Unlinking also
ends the account's sessions that the wallet signed in (`auth_sessions.method = 'siwe'`).

Google sign-in (#10) asks for `openid profile` only: the account key is Google's `sub`, the name
becomes the first display name, and the address is neither requested nor stored. Google and GitHub
each show on the login page only when both of their values are set. The Google OAuth app stays in
Testing until there is a domain (#126), so only the test users listed in Google Auth Platform →
Audience can sign in; Google blocks everyone else on its own page.

Email sign-in (#61) is a 6-digit one-time code, not Auth.js's email provider (that one needs a
database adapter). `POST /api/auth/email/code` stores an HMAC of the code (keyed with the
Auth.js secret) in `email_login_codes` and mails it through the Gmail API as `GMAIL_SENDER`
(`src/lib/mail.ts`); the `email-code` Credentials provider checks it. A code lasts 10 minutes,
works once and is void after 5 tries. Per address at most one code a minute and 5 an hour, per client IP
(`cf-connecting-ip`, IPv6 by its /64, stored as an HMAC) 10 an hour, and 400 mails a day in total (`mail_budget`,
below Gmail's consumer limit). These limits live in D1, because `rateLimit()` is approximate,
per location and per minute on Workers. A refused request leaves the live code alone. The proven address is the
identity (`user_identities`, provider `email`); a GitHub account with the same address stays
a separate account. Without the Gmail values, dev and e2e write mails to the server log or
`EMAIL_DEV_OUTBOX`, and production shows no email sign-in. If Google revokes the refresh
token (password change, 6 months unused), sending fails with `invalid_grant` in the log:
redo step 4 of the setup on #61.

Admins (`users.is_admin`, M1.6) are checked with `requireAdmin()`, which reads the flag from
the database on every call, so revoking takes effect at once. Nobody is admin by default; grant
or revoke with `node scripts/grant-admin.mjs <user id> --target local|preview [--revoke]` (preview:
add `--env-file` for `.env.tools`, see the script header), so no account id is ever committed.

Sessions are Auth.js JWTs (the SIWE Credentials provider rules out database sessions), but
each JWT carries a `sid` that must be a live row in `auth_sessions`, checked on every
`auth()`. Sign-out deletes the row, so a copied cookie dies with it.
`revokeUserSessions()` ends all of a user's sessions, and deleting a user cascades. Rows
slide their expiry (30 days) at most once a day.

Actions that cannot be undone use `requireRecentSignIn()` instead of `requireUserId()`: the
session must come from a real sign-in in the last 10 minutes (`signedInAt`, stamped into the
signed JWT at sign-in only, never on refresh or `update()`), else 403 with `details.reauth`
and the client asks the user to sign in again. Deleting the account uses it (#105).

CSRF: Auth.js guards its own routes with its CSRF token. For our API, `getUserId()` treats
a cross-site request (`Sec-Fetch-Site`, else `Origin` vs `Host`) as anonymous and
`requireUserId()` answers 403, so another site can't act with the user's cookie. Same-site
counts as foreign too, because other Workers on the account's `*.workers.dev` subdomain
are same-site.
