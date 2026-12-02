-- OAuth identities (M0.4): maps a provider account (GitHub now, Google in M1.3) to one app user.
-- Without it, Auth.js JWT sessions without an adapter give every OAuth login a random id.
CREATE TABLE IF NOT EXISTS user_identities (
  provider TEXT NOT NULL,
  provider_account_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (provider, provider_account_id)
);

CREATE INDEX IF NOT EXISTS idx_user_identities_user ON user_identities(user_id);
