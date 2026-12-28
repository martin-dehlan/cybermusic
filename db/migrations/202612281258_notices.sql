-- Notices of illegal content from anyone, account or not (M6.5, #44), and the statement of
-- reasons the uploader reads after a takedown. Only admins read notices (features/moderation/server/notices.ts).
CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL UNIQUE,        -- random; the sender quotes it
  category TEXT NOT NULL,                -- NOTICE_CATEGORIES in features/moderation/schemas.ts
  location TEXT NOT NULL,                -- the link as the sender gave it, never opened by us
  target_type TEXT,                      -- what the link points at, if it is a song, track or comment here
  target_id INTEGER,                     -- no foreign key, like in reports
  explanation TEXT NOT NULL,
  name TEXT,
  email TEXT,                            -- not verified
  created_at INTEGER NOT NULL,
  closed_at INTEGER,                     -- NULL = open
  closed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  outcome TEXT CHECK (outcome IN ('removed', 'kept')),
  answer TEXT                            -- the reasons the sender is given
);
CREATE INDEX IF NOT EXISTS idx_notices_closed ON notices(closed_at, id);
CREATE INDEX IF NOT EXISTS idx_notices_created ON notices(created_at);
CREATE INDEX IF NOT EXISTS idx_notices_target ON notices(target_type, target_id);

-- As in 202612271110_moderation.sql: the database checks the role itself, and a decision stays.
-- (closed_by alone may change: a deleted admin account leaves it, ON DELETE SET NULL.)
CREATE TRIGGER IF NOT EXISTS notices_closed_once_by_admins
BEFORE UPDATE OF closed_at, outcome, answer ON notices
WHEN OLD.closed_at IS NOT NULL
  OR NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.closed_by AND is_admin = 1)
BEGIN
  SELECT RAISE(ABORT, 'moderation: admins only');
END;

-- Notices per client and hour. The IP is stored as an HMAC and the row goes after a day.
CREATE TABLE IF NOT EXISTS notice_ip_sends (
  ip_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  sends INTEGER NOT NULL
);

-- One per takedown. It belongs to the uploader and goes with their account.
CREATE TABLE IF NOT EXISTS statements (
  action_id INTEGER PRIMARY KEY REFERENCES moderation_actions(id),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  what TEXT NOT NULL,                    -- 'Your song "Night drive"'
  quote TEXT,                            -- a comment's text
  reason TEXT NOT NULL,
  ground TEXT NOT NULL,                  -- 'law' or 'rules'
  basis TEXT NOT NULL,                   -- which law or rule
  facts TEXT NOT NULL,                   -- why, in the admin's words
  source TEXT NOT NULL,                  -- 'notice' (someone reported it) or 'own'
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_statements_user ON statements(user_id);
