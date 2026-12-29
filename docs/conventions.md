# Conventions for parallel work

Milestones M1–M8 run as parallel lanes (one worktree and session per lane). These rules
keep the lanes from colliding.

## Where code goes
- New feature code goes in `src/features/<feature>/`. Route files in `src/app/` stay thin.
- `src/lib/` is the shared contract: `Db`, `requireUserId`, `api-error`, `api-validate`,
  `rate-limit`, `schemas.ts` primitives. Lanes may **add** to it; changing an existing
  signature needs its own PR that every lane rebases on.
- Schemas live with their feature (`features/<x>/schemas.ts`); shared primitives
  (`ipfsUrl`, `instrumentSchema`) in `lib/schemas.ts`.

## Database
- One migration file per change: `db/migrations/<YYYYMMDDHHMM>_<name>.sql` (UTC time of
  writing). Timestamps instead of numbers, so two lanes never pick the same number.
- Never edit a migration that is on `main`; add a new one. Runbook: `docs/migrations.md`.

## Identity and security
- Identity only from `requireUserId()` / `getUserId()`. Never accept a user id from the client.
- Don't call `auth()` directly in route handlers: `getUserId()`/`requireUserId()` add the
  CSRF check (cross-site = anonymous / 403). Ending sessions goes through `src/lib/auth/sessions.ts`.
- Admin-only routes: `requireAdmin()` (403 for non-admins) instead of `requireUserId()`.
- Read songs, tracks and comments through the `visible_*` views (`docs/architecture.md`,
  Moderation), so what an admin took down stays hidden.
- `rateLimit()` takes one of the limits in `RATE_LIMIT_BINDINGS`, always per 60 seconds (the Workers
  binding knows no longer window). An exact or longer limit is counted in D1.
- Every mutating route: rate limit, parse with the feature schema, `requireUserId()`, check
  ownership, write.
- Wallet proofs go through `verifySiweProof` with the right purpose (`sign-in`, `link-wallet`).
- Secrets only in env (`.env`, `.env.tools`, Worker secrets), never in git. `npm run hooks:install`
  once per clone runs gitleaks before every commit.

## Every PR
- Branch per concept (`feat/`, `fix/`, `chore/`, `docs/`, `refactor/`), Conventional Commits.
- `npm run ci` green; `npm run test:e2e` when routes, auth or pages changed.
- pr-reviewer before opening; `Closes #n` in the body.
- GitHub CI (`.github/workflows/ci.yml`) and `npm run ci` locally both gate a merge.
