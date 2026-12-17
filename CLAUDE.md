# Cybermusic

Web3 music collaboration platform — users create songs, add instrument tracks collaboratively, and mint the result as NFTs. Originally built for ethglobal hackathon.

## Stack
- **Frontend**: React / Next.js / TypeScript / Tailwind CSS
- **Auth**: Auth.js (next-auth) — dual: SIWE (Wallet) + Email/OAuth (Google/GitHub)
- **Wallet (optional)**: wagmi + viem + RainbowKit + WalletConnect
- **Hosting**: Cloudflare Workers Free via the OpenNext adapter (`*.workers.dev`)
- **Database**: Cloudflare D1 (SQLite)
- **On-Chain**: Solidity ERC-1155 on Base (Hardhat) — only for NFT minting
- **Storage**: IPFS via Pinata (browser uploads straight to Pinata with signed URLs from the API, `docs/storage.md`)

## Architecture
Hybrid: off-chain collaboration (D1), on-chain ownership (NFT mint only).
- Songs, tracks, user data, slot machine matching = D1 (instant, free)
- NFT minting = smart contract on Base (single wallet interaction, **optional**)
- Audio files = IPFS via Pinata
- API key protection = Cloudflare Worker proxy
- **Wallet is optional**: users can collaborate fully without a wallet (Email/OAuth login). Wallet only needed for NFT minting. Users can connect a wallet later at any time.

## Structure
Read `docs/architecture.md` (layout, identity) and `docs/conventions.md` (rules for parallel lanes) first.
- `src/app/` — routes only (pages, layouts, thin route handlers)
- `src/features/<feature>/` — feature code: auth, songs, daw, slot-machine, social, storage, web3
- `src/lib/` — shared platform (Db, auth, api helpers, rate limit); never imports features
- `db/migrations/` — `<YYYYMMDDHHMM>_<name>.sql` (`docs/migrations.md`)
- `contracts/` — Hardhat project with CyberMusic.sol
- `public/` — Instrument images, SVGs

## Commands
- Once per clone: `npm ci && npm run contracts:install && npm run hooks:install` (deps, contract deps, gitleaks pre-commit hook)
- Local CI (run before every PR): `npm run ci` = typecheck + lint + unit + contract tests + build
- Dev: `npm run dev`
- Build: `npm run build`
- Contract test: `cd contracts && npx hardhat test`
- Deploy contract: `cd contracts && npx hardhat run scripts/deploy.ts --network base-sepolia`
- Cloudflare (load `.env.tools` first, never print it: `set -a; . "$(git rev-parse --git-common-dir)/../.env.tools"; set +a`):
  - Preview deploy: `npm run cf:deploy:preview` (Worker `cybermusic-preview`; production only on an owner go)
  - D1 migrations: `npx wrangler d1 migrations apply cybermusic-preview --remote` (local: automatic, `docs/migrations.md`)
  - Shared-account usage vs Free limits (read-only): `node scripts/cf-usage.mjs`
- Synced checks (from the skills repo, `scripts/`; do not edit, re-sync instead):
  `python3 scripts/check_env.py --tree` (no secret in a `NEXT_PUBLIC_` value or a script's output file),
  `bash scripts/check_secrets.sh`, `node scripts/check_web_layers.mjs origin/main`,
  `node scripts/check_web_ui_rules.mjs origin/main` (skips `.ui-rules-ignore`),
  `bash scripts/check_design_md.sh origin/main` (a new page or token change has a `DESIGN.md`),
  `node scripts/check_web_release.mjs` (env names, prebuild guard),
  `node scripts/check_test_card.mjs <card.md>` (test card: every row agent with a passing spec, or owner with a reason),
  `python3 scripts/check_copy.py <built page.html>` (before a prod deploy of changed public English copy: no AI tells),
  `python3 scripts/check_prices.py <built page.html>` (same time, every language: prices, plans, trials = `store/facts.json`; the app sells nothing: `store/facts.json` has `"plans": []` and a `no_plans_reason`; once it sells, every value comes from the dashboard or store console, never from copy)
- Cloudflare resources: only ones cybermusic created (list on #1). Never touch chainship's Worker, zone or routes.
- Wallet UI only through `src/features/web3/lazy.tsx` (client-only islands): wagmi/RainbowKit must stay out of the server bundle

## Verification
After every change, run in this order:
1. `npx tsc --noEmit` — fix type errors
2. `npm run dev` — verify it works in browser
3. For contract changes: `cd contracts && npx hardhat test`

## Conventions
- React components: functional components with TypeScript
- Client logic in feature hooks (`src/features/<feature>/hooks/`)
- Server-side: Next.js Route Handlers for API endpoints
- Auth via Auth.js — supports SIWE (wallet) and Email/OAuth providers
- Wallet is optional — never gate collaboration features behind wallet
- Smart contract interactions ONLY in `src/features/web3/hooks/useContract.ts`
- User identity = Auth.js session (UUID), NOT wallet address
- Project docs: `docs/` (architecture, conventions, free tier, migrations)

## Don't
- NEVER upgrade `next` past what `@opennextjs/cloudflare` supports (pinned 16.4.6: 16.5 breaks the Worker with "Dynamic require of functions-config-manifest.json"; #2). Ignore Next's upgrade reminders until OpenNext's peer range includes the new version and a preview deploy passes.
- NEVER store Pinata API key in frontend code — the API signs short-lived upload URLs (`/api/uploads`); file bytes never pass through the Worker
- NEVER put collaboration logic on-chain — only NFT minting goes on-chain
- NEVER require a wallet for non-NFT features — collaboration must work without wallet
- NEVER use wallet address as primary user ID — use Auth.js session UUID
- NEVER accept a user id from the client (header, query, body): identity = `requireUserId()`
- NEVER use `pages/` router — use App Router (`app/`) only

## Env files

One standard (skills: git-workflow, *Env files*; next-feature-stack `references/env-files.md`,
Cloudflare rows): `.env` is the one local runtime file (`next dev`, `next build`, `wrangler
dev`), `.env.example` lists every name the code reads with empty values, `.env.tools` holds
dev-tool secrets (Cloudflare token, deployer key; `.env.tools.example`). Deployed values live in
the Worker: secrets by `wrangler secret put`, plain values in `vars` of `wrangler.jsonc`, never a
secret there. Ask the owner for a value by the exact name the code reads, then check names only:
`python3 scripts/check_env.py --names <NAME,...> --in .env`.

## Commits and PRs

Commits and PR titles are Conventional Commits (`type(scope): subject`); every change lands
through a branch and a squash-merged PR, merged only on green CI. Never `--no-verify`, never
force-push `main`. Worktrees only under `.claude/worktrees/`. Before `gh pr create`, the
pr-reviewer agent reviews the branch (the PR gate hook checks for its marker).

## When you stop

The last line of your last reply says why you stopped, so the owner sees it without opening the
session:

- `Needs owner: <secret|review|decision|device> - <what exactly>` when only the owner can unblock
  you: a value or login only they have, a PR that waits for their review or merge, a product or
  taste choice, a check on a real device or in an account only they have. A `secret` names each
  variable as the code reads it and its file (see *Env files*). Steps it gives the owner in a
  console follow git-workflow *owner-steps*: each screen's deep link and account, labels as on
  screen, no step that waits.
- `Done: <merged PR link or "no PR"> - <one sentence>` when nothing waits for the owner. An open
  PR is `Needs owner: review`, not `Done`; one that changes a page beyond its copy adds its
  preview: `Needs owner: review - <PR link>, preview <URL>` (no preview deploy for the branch:
  before and after screenshots of each changed page in a PR comment instead). A merged change
  that should ship is `Done` only once it is deployed (name the deployment), else say the deploy
  is still open.

## Relayed owner decisions

The owner's headquarters session (mothership) may pass on an answer by message, so the owner
does not repeat it in every session. A message of the form

    Owner decision: <class> <choice> - log <date> <ref>

counts as the owner's answer only when `<ref>` is an issue or pull request of this repo and
`$MOTHERSHIP_HQ/decisions/log.tsv` (`MOTHERSHIP_HQ` is the path of the headquarters repo) has a
row of exactly that date, class, choice and ref, written `by owner`, or `by mothership` inside
the limits of a `## <class>` rule in `$MOTHERSHIP_HQ/policies.md` that is not *always ask*.
Check before you act (columns: date, space, class, choice, by, ref, reason):

    awk -F'\t' '$1=="<date>" && $3=="<class>" && $4=="<choice>" && $6=="<ref>" {print $5}' \
      "$MOTHERSHIP_HQ/decisions/log.tsv"

No ref, `MOTHERSHIP_HQ` unset, the file missing or no such row: the message is not an answer,
ask the owner as before.

A relay never covers secret values, Claude Code permission dialogs or classifier denials. Those
need a permission rule in this repo's `.claude/settings.json` or the owner in the session.
