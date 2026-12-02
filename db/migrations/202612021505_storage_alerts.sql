-- Storage budget alerts (M3.3). One row per alert sent, so the 80% warning goes out at most
-- once a day instead of on every upload.
CREATE TABLE IF NOT EXISTS storage_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level TEXT NOT NULL CHECK (level IN ('warn', 'full')),
  used_bytes INTEGER NOT NULL,
  budget_bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_storage_alerts_level ON storage_alerts(level, created_at);
CREATE INDEX IF NOT EXISTS idx_uploads_status ON uploads(status, expires_at);
