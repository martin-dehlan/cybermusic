-- How each session was signed in (M1.2): the Auth.js provider id ('siwe', 'github', ...).
-- Unlinking a wallet revokes the account's 'siwe' sessions, so a lost or leaked wallet is cut
-- off. Rows from before this migration stay 'unknown' and are not revoked by an unlink; that
-- only affects preview sessions (no production yet) and they end on sign-out or expiry.
ALTER TABLE auth_sessions ADD COLUMN method TEXT NOT NULL DEFAULT 'unknown';
