-- Admin moderation (M6.4, #43): the action log, what is taken down, and which action closed a report.
-- D1 has no row-level security, so the rules live in triggers and views:
--   * only a user with is_admin = 1 at that moment can add an action, whatever the code above does;
--   * the log can only grow;
--   * `takedowns` follows the log and cannot be written any other way;
--   * the public API reads songs, tracks and comments through the visible_* views.

-- `target_id` has no foreign key, like in reports: the log outlives its target (AUTOINCREMENT ids).
-- No names or texts of the target are copied here, so deleting an account leaves none behind.
CREATE TABLE IF NOT EXISTS moderation_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL CHECK (action IN ('takedown', 'delete_files', 'restore', 'dismiss')),
  target_type TEXT NOT NULL CHECK (target_type IN ('song', 'track', 'comment')),
  target_id INTEGER NOT NULL,
  admin_id TEXT REFERENCES users(id) ON DELETE SET NULL, -- NULL once the admin's account is deleted
  reason TEXT,                                           -- takedown: what the uploader is told (features/moderation/schemas.ts)
  note TEXT,                                             -- for admins only
  cids TEXT,                                             -- delete_files: the files, separated by spaces, to retry a failed unpin
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_moderation_actions_target ON moderation_actions(target_type, target_id);

-- One row per thing that is down now.
CREATE TABLE IF NOT EXISTS takedowns (
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  action_id INTEGER NOT NULL REFERENCES moderation_actions(id),
  PRIMARY KEY (target_type, target_id)
);

-- NULL = open.
ALTER TABLE reports ADD COLUMN action_id INTEGER REFERENCES moderation_actions(id);
CREATE INDEX IF NOT EXISTS idx_reports_target ON reports(target_type, target_id, action_id);

CREATE TRIGGER IF NOT EXISTS moderation_actions_admins_only
BEFORE INSERT ON moderation_actions
WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.admin_id AND is_admin = 1)
BEGIN
  SELECT RAISE(ABORT, 'moderation: admins only');
END;

-- INSERT OR REPLACE would swap an entry without firing the delete trigger below.
CREATE TRIGGER IF NOT EXISTS moderation_actions_no_replace
BEFORE INSERT ON moderation_actions
WHEN EXISTS (SELECT 1 FROM moderation_actions WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'moderation: the log cannot be changed');
END;

CREATE TRIGGER IF NOT EXISTS moderation_actions_not_twice
BEFORE INSERT ON moderation_actions
WHEN NEW.action = 'takedown'
  AND EXISTS (SELECT 1 FROM takedowns WHERE target_type = NEW.target_type AND target_id = NEW.target_id)
BEGIN
  SELECT RAISE(ABORT, 'moderation: already taken down');
END;

CREATE TRIGGER IF NOT EXISTS moderation_actions_needs_takedown
BEFORE INSERT ON moderation_actions
WHEN NEW.action IN ('restore', 'delete_files')
  AND NOT EXISTS (SELECT 1 FROM takedowns WHERE target_type = NEW.target_type AND target_id = NEW.target_id)
BEGIN
  SELECT RAISE(ABORT, 'moderation: not taken down');
END;

-- The one change allowed: a deleted admin account leaves the log (ON DELETE SET NULL).
CREATE TRIGGER IF NOT EXISTS moderation_actions_no_update
BEFORE UPDATE ON moderation_actions
WHEN NEW.admin_id IS NOT NULL
  OR EXISTS (SELECT 1 FROM users WHERE id = OLD.admin_id)
  OR NEW.id IS NOT OLD.id
  OR NEW.action IS NOT OLD.action
  OR NEW.target_type IS NOT OLD.target_type
  OR NEW.target_id IS NOT OLD.target_id
  OR NEW.reason IS NOT OLD.reason
  OR NEW.note IS NOT OLD.note
  OR NEW.cids IS NOT OLD.cids
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'moderation: the log cannot be changed');
END;

CREATE TRIGGER IF NOT EXISTS moderation_actions_no_delete
BEFORE DELETE ON moderation_actions
BEGIN
  SELECT RAISE(ABORT, 'moderation: the log cannot be changed');
END;

CREATE TRIGGER IF NOT EXISTS moderation_actions_takedown
AFTER INSERT ON moderation_actions
WHEN NEW.action = 'takedown'
BEGIN
  INSERT INTO takedowns (target_type, target_id, action_id) VALUES (NEW.target_type, NEW.target_id, NEW.id);
END;

CREATE TRIGGER IF NOT EXISTS moderation_actions_restore
AFTER INSERT ON moderation_actions
WHEN NEW.action = 'restore'
BEGIN
  DELETE FROM takedowns WHERE target_type = NEW.target_type AND target_id = NEW.target_id;
END;

-- `takedowns` only takes what the newest takedown or restore in the log says.
CREATE TRIGGER IF NOT EXISTS takedowns_from_log_only
BEFORE INSERT ON takedowns
WHEN NOT EXISTS (
  SELECT 1 FROM moderation_actions
  WHERE id = NEW.action_id AND action = 'takedown'
    AND target_type = NEW.target_type AND target_id = NEW.target_id
    AND id = (SELECT MAX(id) FROM moderation_actions
              WHERE target_type = NEW.target_type AND target_id = NEW.target_id AND action IN ('takedown', 'restore'))
)
BEGIN
  SELECT RAISE(ABORT, 'moderation: takedowns follow the log');
END;

CREATE TRIGGER IF NOT EXISTS takedowns_no_update
BEFORE UPDATE ON takedowns
BEGIN
  SELECT RAISE(ABORT, 'moderation: takedowns follow the log');
END;

CREATE TRIGGER IF NOT EXISTS takedowns_lifted_by_log_only
BEFORE DELETE ON takedowns
WHEN NOT EXISTS (
  SELECT 1 FROM moderation_actions
  WHERE action = 'restore' AND id > OLD.action_id
    AND target_type = OLD.target_type AND target_id = OLD.target_id
)
BEGIN
  SELECT RAISE(ABORT, 'moderation: takedowns follow the log');
END;

-- A report starts open, and is closed once, by a logged decision about the same target.
CREATE TRIGGER IF NOT EXISTS reports_start_open
BEFORE INSERT ON reports
WHEN NEW.action_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'moderation: a report starts open');
END;

CREATE TRIGGER IF NOT EXISTS reports_closed_by_log_only
BEFORE UPDATE OF action_id ON reports
WHEN OLD.action_id IS NOT NULL
  OR NOT EXISTS (
    SELECT 1 FROM moderation_actions
    WHERE id = NEW.action_id AND action IN ('takedown', 'dismiss')
      AND target_type = OLD.target_type AND target_id = OLD.target_id
  )
BEGIN
  SELECT RAISE(ABORT, 'moderation: reports are closed by the log');
END;

-- What the public API may show. A song takes its tracks and comments down with it.
CREATE VIEW IF NOT EXISTS visible_songs AS
SELECT s.* FROM songs s
WHERE NOT EXISTS (SELECT 1 FROM takedowns d WHERE d.target_type = 'song' AND d.target_id = s.id);

CREATE VIEW IF NOT EXISTS visible_tracks AS
SELECT t.* FROM tracks t
WHERE NOT EXISTS (SELECT 1 FROM takedowns d WHERE d.target_type = 'track' AND d.target_id = t.id)
  AND NOT EXISTS (SELECT 1 FROM takedowns d WHERE d.target_type = 'song' AND d.target_id = t.song_id);

CREATE VIEW IF NOT EXISTS visible_comments AS
SELECT c.* FROM comments c
WHERE NOT EXISTS (SELECT 1 FROM takedowns d WHERE d.target_type = 'comment' AND d.target_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM takedowns d WHERE d.target_type = 'song' AND d.target_id = c.song_id);
