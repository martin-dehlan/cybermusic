---
paths:
  - "db/migrations/**"
---

# Migration rules (loaded when you touch a migration)

Cybermusic uses Cloudflare D1 (SQLite), not Supabase: the full runbook is `docs/migrations.md`.

- New file `db/migrations/<YYYYMMDDHHMM>_<name>.sql` (UTC). Never edit a migration that is on `main`.
- Plain SQLite that also runs on D1. No `BEGIN`/`COMMIT` (each file is one transaction).
- `ADD COLUMN` cannot add `UNIQUE`: use a separate `CREATE UNIQUE INDEX`.
- Table rebuild: `PRAGMA defer_foreign_keys = true`, not `foreign_keys = OFF` (a no-op in a transaction).
- Additive only: new columns nullable or with a constant default; drop or rename in a later migration
  after the code stopped using it (expand → deploy → contract).
- Depend only on migrations already on `main` when you branch (lanes merge out of order).
- Remote D1: apply before the deploy that needs it; the production database only with the owner's go.
- No secrets, keys, account ids or real emails in a migration.
