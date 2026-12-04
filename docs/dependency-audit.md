# Dependency audit (#70)

State on 2026-12-04, after #109, #111 and #70. Run it again with `npm audit --omit=dev`.

| | Total | Critical | High | Moderate |
|---|---|---|---|---|
| #64 branch (wagmi 2 for RainbowKit 2) | 93 | 6 | 39 | |
| main before #109 | 56 | 3 | 23 | 29 |
| now | 27 | 0 | 19 | 8 |

The 27 entries come from **3 leaf packages**. All the other entries are their parents. npm lists every package on the path (`@wagmi/connectors`, `@reown/appkit*`, `@walletconnect/*`, `viem`, `abitype`, `rainbowkit`, `wagmi`, …), but none of those has an advisory of its own.

## Remaining findings and why they are not reachable

The wallet stack (wagmi, RainbowKit and their connectors) runs in the browser only, through the client islands in `src/features/web3/lazy.tsx`. It is not in the Worker bundle: `npm run cf:build`, then search `.open-next/server-functions/default/handler.mjs` for `walletconnect`, `@reown`, `@metamask` or `wagmi`, and nothing is found. So none of the findings below runs on our server. In the browser, the worst case is a user's own tab hanging on input from a wallet service it chose to connect to.

| Leaf | Severity | Where | Why not reachable |
|---|---|---|---|
| `zod` 3.22.4 and 3.25.76 (<4.6.6) | high | `@reown/appkit-wallet`, `@coinbase/cdp-sdk` (both under `@wagmi/connectors`) | Memory exhaustion while validating oversized collections. These copies only validate wallet SDK messages in the browser. The fix is zod 4, a major version these SDKs don't support. The app's own zod (API input on the Worker) is ^4.6.7, which is fixed. |
| `decode-uri-component` ≤0.5.0, through `query-string` | high | `@walletconnect/utils` | Denial of service on malformed percent-encoding. It parses WalletConnect pairing URIs in the browser only. There is no fixed 0.2.x; 0.5.1 is ESM-only, and query-string 7 requires it from CommonJS, so an override would break it. |
| `uuid` <11.1.1 | moderate | `@metamask/sdk`, `@metamask/utils` (also under `@gemini-wallet/core`) | The bounds check is missing only in v3, v5 and v6 when a `buf` argument is passed. These packages import only `v4` and `validate`. The app's own uuid (Worker, `src/lib/auth/identities.ts`, `v4` only) is updated to the fixed 13.0.x. |

The fix npm offers for all three is wagmi 3, which RainbowKit 2 doesn't support. See below.

## Overrides (`package.json`)

| Override | Why | Drop when |
|---|---|---|
| `ws@^8` → `^8.23.0`, `ws@^7` → `^7.5.14` (keep this order: npm matches selectors in key order, and a peer range of `*` would otherwise be rewritten to ws 7) | ws advisories (memory exhaustion, uninitialized memory) | the WalletConnect, viem and ethers trees require fixed ws themselves |
| `@coinbase/cdp-sdk` → `axios` `^1.22.0` | cdp-sdk pins axios 1.13.6 exactly (SSRF and prototype-pollution advisories) | cdp-sdk depends on axios ≥1.20 |
| `@sentry/bundler-plugins` → `glob` `^14.0.6` | #110 (glob and minimatch advisories, build time only) | Sentry's plugin depends on glob ≥14.0.6 |
| `valtio` → `use-sync-external-store` `^1.4.0` | valtio 1.x pins 1.2.0, which only allows React ≤18 (#71) | the valtio that the wallet SDKs use allows React 19 |

Leaf packages updated within their ranges in #70: `form-data`, `follow-redirects`, `socket.io-parser`, `source-map-js`, `browserslist`, `baseline-browser-mapping`, `@babel/core`.

## RainbowKit and wagmi 3

- RainbowKit 2.2.11 (the latest) still needs `wagmi ^2.9.0`. Re-check at each release: `npm view @rainbow-me/rainbowkit@latest peerDependencies`.
- RainbowKit stays pinned at **2.2.10**, because 2.2.11 moves to `ua-parser-js` 2.x, which is AGPL-3.0-or-later. Check the license tree before any RainbowKit bump.
- The alternative is to drop RainbowKit for wagmi 3's own connectors and our own connect dialog. That fits the M7 design work and would remove the whole `@wagmi/connectors` 6 tree from this list.

Dev-only findings are not covered here: the full `npm audit` (without `--omit=dev`) lists 48 entries, all of them already on main before #70 (test, lint and build tooling such as vitest, happy-dom, cross-spawn, minimatch under typescript-eslint). They run on developer machines and in CI only.

Zod 4.5 and later count `.min`, `.max` and `.length` on strings in Unicode code points, not UTF-16 units. Our text limits (song name, comment, profile name and bio) therefore accept up to twice as many UTF-16 units for emoji-heavy text. D1 has no length checks, and the limits now match SQLite `length()`.
