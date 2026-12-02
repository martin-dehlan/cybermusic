# Free-tier budget

Owner rule: free tiers only, no card, no own domain (`*.workers.dev`). Figures from the plan
on #1; re-checked against live docs in the M0.1 spike (#2).

| Resource | Free limit | Design consequence |
|---|---|---|
| Workers requests | 100k/day | static assets don't count |
| Workers CPU | 10 ms/request | heavy pages static or client-rendered; measured in #2 |
| Worker size | 3 MiB compressed | server-only deps stay small; measured in #2 |
| D1 | 5M rows read/day, 100k rows written/day, 500 MB/DB | batch counters and notifications; anonymous requests must not write (SIWE nonces are stateless for this reason) |
| KV | 100k reads/day, **1k writes/day** | no per-request writes (rate limiting moves off KV, #6) |
| R2 | needs a card | not used |
| Pinata (IPFS) | about 1 GB (to confirm) | compress audio in the browser, per-user quota (#24, #25) |
| Base Sepolia | faucet gas | testnet-only deployer and signer keys |

Fallback if Next.js on Workers Free does not fit (approved): static export on Workers static
assets plus one small API Worker.
