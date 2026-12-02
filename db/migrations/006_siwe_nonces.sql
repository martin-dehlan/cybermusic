-- SIWE nonces that were already used (M0.4). Nonces are issued statelessly (HMAC, see
-- src/lib/siwe.ts); a row is written only after a valid signature, and the primary key
-- rejects a replay. Rows can be pruned once expires_at has passed.
CREATE TABLE IF NOT EXISTS siwe_used_nonces (
  nonce TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_siwe_used_nonces_expires ON siwe_used_nonces(expires_at);
