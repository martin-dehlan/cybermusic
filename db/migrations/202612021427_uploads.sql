-- Browser uploads to Pinata (M3.1). A row is written when the API signs an upload URL
-- ('pending') and completed once the server has checked the file with Pinata ('complete').
-- The Worker never carries file bytes. Base for per-user quota (M3.3) and unpin (M3.4).
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,                                   -- random UUID, bound into the signed URL
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('audio', 'image', 'metadata')),
  mime_type TEXT NOT NULL,                               -- type the client declared (URL allows the kind's list)
  max_bytes INTEGER NOT NULL,                            -- the size cap the URL allows
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'complete')),
  file_id TEXT UNIQUE,                                   -- Pinata file id, once complete
  cid TEXT,
  size INTEGER,                                          -- bytes Pinata reports
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER NOT NULL,                           -- signed URL expiry (unix seconds)
  completed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_uploads_user ON uploads(user_id, status);
CREATE INDEX IF NOT EXISTS idx_uploads_cid ON uploads(cid);
