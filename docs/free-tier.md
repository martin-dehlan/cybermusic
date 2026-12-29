# Free-tier budget

Owner rules: free tiers only, no card, no own domain (`*.workers.dev`). The Cloudflare account
is **shared with chainship**: Workers, D1 and KV limits are per account, so cybermusic's budget
is what chainship leaves (owner decision 2026-12-02; if it gets tight, chainship moves out).
Never modify chainship resources. Figures checked against the live docs on 2026-12-02 (#2).

| Resource | Free limit (per account) | chainship uses | Design consequence |
|---|---|---|---|
| Workers requests | 100,000/day (Error 1027 beyond) | ~160–300/day | static assets don't count |
| Workers CPU | 10 ms/request, "some built-in flexibility"; consistent overruns are terminated (1102) | p50 7–9 ms, p99 18–60 ms | prerendered shells + client fetch; measured: see `docs/architecture.md` |
| Worker startup | 1 s for global scope | | keep the server bundle small (wallet UI client-only) |
| Worker size | 64 MiB uncompressed (no compressed limit any more) | | ours: ~9 MB / 2.0 MB gzip (2026-12-02) |
| Workers per account | 100 | 1 | preview + production = 2 |
| Subrequests | 50/request; D1 queries count | | batch D1 queries (`db.batch` = 1) |
| D1 | 5M rows read/day, 100k rows written/day, 10 DBs, 500 MB/DB, 5 GB total | none | batch counters and notifications; anonymous requests never write (SIWE nonces are stateless for this reason) |
| KV | 100k reads/day, **1k writes/day**, 1k deletes/lists/day | none | not used: no per-request writes (#6) |
| Rate Limiting binding | no quota or price in the docs (checked 2026-12-29); windows of 10 or 60 s only | | one binding per limit in `wrangler.jsonc`; approximate and per location, so exact or longer limits are counted in D1 |
| Workers Logs | 0.5 GB/day ingestion, 7 days retention (Observability pricing from 2026-12-01) | | log one line per error, not per request |
| R2 | needs a card | | not used (OpenNext uses the static-assets cache) |
| Pinata | 1 GB storage, 10 GB bandwidth, ~500 files, ~10k requests (per month, page is not explicit) | | compress audio in the browser, per-user quota (#24, #25); 500 files is the tightest limit |
| Base Sepolia | faucet gas | | testnet-only deployer and signer keys |

**Usage check:** `node scripts/cf-usage.mjs [days]` (read-only, after loading `.env.tools`)
prints daily account usage per Worker and D1 against these limits and exits 3 when any is at 80%.
Cloudflare has no native usage alert on Free; M8.5 runs this check on a cron trigger and alerts.

Fallback if Next.js on Workers Free does not hold up (approved): static export on Workers static
assets plus one small API Worker. Trigger: requests with status "exceeded resources" (Error 1102) showing up day after day in `cf-usage`.
