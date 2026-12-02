-- Single-use SIWE nonces (M0.4). Issued by GET /api/auth/siwe, consumed on sign-in or wallet link.
CREATE TABLE IF NOT EXISTS siwe_nonces (
  nonce TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_siwe_nonces_expires ON siwe_nonces(expires_at);
