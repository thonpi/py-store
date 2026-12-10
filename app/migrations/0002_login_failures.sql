-- Wrong-password attempts, to lock a username for 15 minutes after 10 failures.
CREATE TABLE login_failures (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_login_failures_user ON login_failures(username, created_at);
