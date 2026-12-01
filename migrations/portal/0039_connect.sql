-- Ronchi Connect (Aaron, 2026-11-30): a record of every remote support session a customer allowed.
-- Who connected, when, to which computer, what the customer allowed, the chat and Ronchi's notes.
-- The screen itself is never stored: it goes straight between the two computers.
CREATE TABLE connect_sessions (
  id          TEXT PRIMARY KEY,
  started_at  TEXT NOT NULL,
  ended_at    TEXT NOT NULL,
  end_reason  TEXT NOT NULL,
  device_name TEXT NOT NULL,
  os          TEXT NOT NULL DEFAULT '',
  app_version TEXT NOT NULL DEFAULT '',
  host_ip     TEXT NOT NULL DEFAULT '',
  machine     TEXT NOT NULL DEFAULT '',      -- machine number the engineer picked, if any
  people      TEXT NOT NULL,                 -- JSON: [{ userId, name, joinedAt, leftAt }]
  allowed     TEXT NOT NULL,                 -- JSON: { control, files }
  notes       TEXT NOT NULL DEFAULT '',
  chat        TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX connect_sessions_started ON connect_sessions (started_at DESC);
CREATE INDEX connect_sessions_machine ON connect_sessions (machine, started_at DESC);
