# Cybermusic

Web3 music collaboration platform. Make songs with other musicians, then mint the result as an NFT.

Originally built for an ethglobal hackathon (March 2022). That version is frozen as the [`hackathon-2022`](https://github.com/martin-dehlan/cybermusic/tree/hackathon-2022) tag and branch. `main` is v2, a rewrite on a modern stack; the plan is in [#1](https://github.com/martin-dehlan/cybermusic/issues/1).

## How it works

1. **Create a song.** Set its name, BPM and length.
2. **Add instrument tracks**, such as bass, guitar, drums, piano or vocals.
3. **Slot machine.** Spin to get matched to an open track in someone else's song.
4. **Upload audio.** The song's creator, or the musician who claimed the track, records or uploads it.
5. **Mix.** The browser mixes all tracks.
6. **Mint an NFT (optional).** Mint the finished song as an ERC-1155 NFT on Base.

You don't need a wallet to collaborate. Only minting needs one.

## Tech Stack

| Layer | Tech |
|---|---|
| Frontend | React, Next.js 16, TypeScript, Tailwind CSS |
| Auth | Auth.js (SIWE wallet, Google and GitHub OAuth, email one-time code) |
| Wallet | wagmi, viem, RainbowKit, WalletConnect |
| Database | SQLite (local) / Cloudflare D1 (production) |
| Storage | IPFS via Pinata |
| Smart Contract | Solidity ERC-1155, Hardhat, Base chain |
| Hosting | Cloudflare Workers Free via OpenNext (`*.workers.dev`) |

## Setup

```bash
# Install dependencies
npm install

# Set up environment variables
cp .env.example .env
# Fill in: NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID, NEXTAUTH_SECRET, PINATA_JWT

# Run dev server
npm run dev

# Open http://localhost:3000
```

### Smart Contract

```bash
cd contracts
npm install

# Run tests
npx hardhat test

# Deploy to Base Sepolia
DEPLOYER_PRIVATE_KEY=0x... npx hardhat run scripts/deploy.ts --network base-sepolia
```

## Project Structure

```
src/
  app/              — routes only (pages, layouts, thin API route handlers)
  features/         — one folder per feature: auth, songs, daw, slot-machine, social, storage, web3
  lib/              — shared platform: Db, auth (Auth.js, SIWE), API helpers, rate limit
  components/       — app shell and shared UI primitives
  types/            — shared domain types

contracts/          — Hardhat project (CyberMusic.sol, ERC-1155, tests, deploy script)
db/migrations/      — <YYYYMMDDHHMM>_<name>.sql, applied in name order
e2e/                — Playwright specs
docs/               — architecture, conventions, free-tier budget, migrations runbook
```

## Database

Async `Db` interface in `src/lib/db.ts` with two adapters:

- **Local dev / tests** → `better-sqlite3` at `db/cybermusic.sqlite` (pending migrations run on first access, see `docs/migrations.md`)
- **Cloudflare Worker** → D1 binding `DB` (`wrangler.jsonc`), read through OpenNext's `getCloudflareContext` (`src/lib/cf-env.ts`)

On Node (dev, build, tests) there is no Worker context and the SQLite adapter is used. Inside the Worker a missing `DB` binding is an error, never a silent fallback.

### Cloudflare preview

```bash
set -a; . ./.env.tools; set +a      # CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID (git-ignored, never print)
npx wrangler d1 migrations apply cybermusic-preview --remote
npm run cf:deploy:preview           # https://cybermusic-preview.cyb4rmusicclub.workers.dev
# The deploy stops while a Worker secret is missing (scripts/check-worker-secrets.mjs; set one with
# `npx wrangler secret put <NAME> --name cybermusic-preview`) and runs `npm run smoke:preview` after.
# NEXT_PUBLIC_* (e.g. the WalletConnect project id) are inlined at build time: export them first,
# or the build silently falls back (injected wallets only).
npm run cf:preview                  # same build, run locally in workerd
```

Production gets its own Worker and D1 in M8, deployed only on an owner go.

## Testing

- `npm test` — Vitest unit tests (schemas, rate-limit, error middleware)
- `npm run test:e2e` — Playwright smoke tests on isolated port 3100
- `cd contracts && npx hardhat test` — Solidity contract tests

## Architecture

**Hybrid: off-chain collaboration, on-chain ownership.**

- Song/track creation, slot machine matching → instant, free (SQLite/D1)
- Audio files → IPFS via Pinata, uploaded straight from the browser with signed URLs (`docs/storage.md`)
- NFT minting → smart contract on Base (single wallet transaction)
- Auth → dual: wallet (SIWE) or email/OAuth. Wallet can be connected later.

## License

[MIT](LICENSE)
