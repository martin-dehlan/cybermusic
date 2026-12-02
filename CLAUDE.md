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
