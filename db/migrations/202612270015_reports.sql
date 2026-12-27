-- Reports of songs, tracks and comments by signed-in users (M6.3, #42). The admin queue (M6.4)
-- reads them. `target_id` has no foreign key: it points into songs, tracks or comments, and a
-- report outlives its target. Those ids are AUTOINCREMENT, so an old report never points at
-- something new. The allowed target types and reasons live in features/moderation/schemas.ts.
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL,                             -- 'song', 'track' or 'comment'
  target_id INTEGER NOT NULL,
  reporter_id TEXT REFERENCES users(id) ON DELETE SET NULL, -- NULL once the reporter's account is deleted
  reason TEXT NOT NULL,
  details TEXT,                                          -- the reporter's own words
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- One report per user and target. Also finds a user's recent reports for the hourly limit.
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_reporter_target ON reports(reporter_id, target_type, target_id);
