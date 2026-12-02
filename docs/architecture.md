# Architecture

Cybermusic v2: a free DAW-style tool for making songs together, with publishing to web3
(Base Sepolia, testnet only) as the twist. Plan and milestones: issue #1.

## Runtime

| Layer | Choice |
|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript, Tailwind 4 |
| Hosting | Cloudflare Workers Free on `*.workers.dev` via the OpenNext adapter (#2). Today the code still uses `@cloudflare/next-on-pages` |
| Data | Cloudflare D1 in production, SQLite (better-sqlite3) locally and in tests |
| Auth | Auth.js v5, JWT sessions. Today: wallet (SIWE) and GitHub. Planned: Google (#10), email one-time code (#61) |
| Audio files | IPFS via Pinata Free, uploaded straight from the browser with signed URLs (`docs/storage.md`) |
| Web3 | ERC-1155 contract on Base Sepolia (`contracts/`, Hardhat), minting only |

Collaboration lives off-chain (D1). Only minting touches the chain, and a wallet is never
needed for anything else.

## Code layout

```
src/
  app/                 routes only: pages, layouts, route handlers (thin: parse, auth, call, respond)
  features/<feature>/  one folder per lane: components/, hooks/, schemas.ts, server logic
    auth/              useAuth, useSiweSignIn (client side of sign-in)
    songs/             songs and tracks: list, dialogs, API client, filters
    daw/               the editor: transport, timeline, mixer, effects, recording, export
      engine/          framework-free AudioEngine on Tone.js (transport, tempo, clips); React via hooks/useAudioEngine
    slot-machine/      instrument picker and matching
    social/            comments, notifications
    storage/           uploads (IPFS)
    web3/              wallet config, contract hooks, mint UI
  lib/                 shared platform; never imports from features/
    auth/              Auth.js config, SIWE verification, OAuth/wallet identities
    db.ts              Db interface + D1 and SQLite adapters
    migrate-sqlite.ts  local migration runner (same history table as wrangler)
    api-auth.ts        requireUserId(): the session is the only source of identity
    api-error.ts, api-validate.ts, rate-limit.ts, sentry.ts, schemas.ts (shared primitives)
    testing/           test helpers (in-memory Db)
  components/          app shell (Navbar) and shared UI primitives (ui/)
  types/               shared domain types and constants (INSTRUMENTS)
db/migrations/         <YYYYMMDDHHMM>_<name>.sql, applied in name order
contracts/             Hardhat project (own package.json)
e2e/                   Playwright specs; e2e/auth.ts mints test-only session cookies
docs/                  this folder
```

Dependency direction: `app → features → lib`. A feature may import another feature's
public hooks or components when it must (e.g. many use `features/auth/hooks/useAuth`), but
never its server internals. `lib` imports nothing from `features` or `app`.

## Identity

The Auth.js session is the only identity. `requireUserId()` takes no request: no header,
query or body can name a user. Wallet sign-in is SIWE with stateless HMAC nonces that are
single use; OAuth accounts map to one app user through `user_identities`. Details:
`src/lib/auth/`.
