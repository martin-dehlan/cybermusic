-- Server-side session registry (M1.1). Sessions stay Auth.js JWTs (the SIWE Credentials
-- provider does not support database sessions), but every JWT carries a `sid` that must
-- exist here. Deleting a row ends that session: sign-out, "sign out everywhere", account
-- deletion (ON DELETE CASCADE). Expired rows can be pruned.
CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at);
