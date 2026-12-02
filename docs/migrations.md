# Migrations runbook

## Writing one
1. `db/migrations/<YYYYMMDDHHMM>_<name>.sql`, UTC timestamp, lowercase snake_case name.
2. Plain SQLite SQL that also runs on D1. Prefer `CREATE ... IF NOT EXISTS`. `ALTER TABLE ...
   ADD COLUMN` cannot add `UNIQUE`: use a separate `CREATE UNIQUE INDEX`.
3. Backward compatible with the code that is live (expand → deploy → contract): add first,
   switch code, remove in a later migration.
4. Each file already runs in one transaction (locally and on D1): no `BEGIN`/`COMMIT`. For a
   table rebuild use `PRAGMA defer_foreign_keys = true`, not `PRAGMA foreign_keys = OFF`
   (a no-op inside a transaction).
5. Lanes merge out of timestamp order, so an up-to-date database can get an older-stamped
   file after newer ones. A migration may only depend on migrations already on `main` when
   you branch.

## Applying
- **Local dev:** automatic on first database access (`src/lib/migrate-sqlite.ts`). A local
  `db/cybermusic.sqlite` from before tracking must be deleted once (the dev server log says so).
- **Tests / e2e:** applied fresh to an in-memory or temp database.
- **D1 (remote):** `npx wrangler d1 migrations apply cybermusic-preview --remote` (production DB later), before deploying
  code that needs the change. Same history table (`d1_migrations`) as the local runner.
