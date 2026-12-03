-- Admin role (M1.6), used by the moderation takedown queue (M6.4). Nobody is admin by default.
-- The first admin is granted with `node scripts/grant-admin.mjs <user id> --target ...`, so no
-- account id is ever committed to git.
ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
