-- Email sign-in with a one-time code (M1.7, #61).
-- One row per address (trimmed, lower case). The code is stored only as an HMAC keyed with the
-- Auth.js secret, so a database copy can't be brute-forced offline. A used, voided or expired
-- code keeps its row (expires_at = 0) for the send limits; rows older than a day are pruned.
CREATE TABLE IF NOT EXISTS email_login_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  -- Tries on the current code; at 5 it is void (6 digits, so 5 guesses = 1 in 200,000).
  attempts INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER NOT NULL,
  -- Hourly send window per address: at most 5 codes an hour, one a minute.
  window_start INTEGER NOT NULL,
  window_sends INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_email_login_codes_sent ON email_login_codes(last_sent_at);

-- Codes asked for per client IP and hour (#61). The in-memory rate limiter is per isolate on
-- Workers, so this is the limit that holds. The IP is stored only as an HMAC; pruned after a day.
CREATE TABLE IF NOT EXISTS email_code_ip_sends (
  ip_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  sends INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_email_code_ip_sends_window ON email_code_ip_sends(window_start);

-- Mails sent per UTC day ('YYYY-MM-DD'), so the app stays below the sender's Gmail limit.
CREATE TABLE IF NOT EXISTS mail_budget (
  day TEXT PRIMARY KEY,
  sent INTEGER NOT NULL DEFAULT 0
);
