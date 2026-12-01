-- Alarm help and training on the customer site (Aaron, approved 2026-11-30). Ronchi America
-- publishes a machine's alarm list, alarm help and how-to pages here from the portal; a customer
-- sees them only for the machines listed for their company, and only when Ronchi America has
-- switched that part on for the company. Entries about live electrical work, passwords or parameter
-- changes never arrive unless someone at Ronchi approved that entry.

-- Which parts each company sees beside the parts catalog.
ALTER TABLE companies ADD COLUMN show_alarms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE companies ADD COLUMN show_training INTEGER NOT NULL DEFAULT 0;

-- A help page from the manual. The same page is reused across machines, so it is stored once.
CREATE TABLE alarm_notes (
  id          TEXT PRIMARY KEY,
  title       TEXT,
  description TEXT,
  consequence TEXT,
  causes      TEXT,
  procedure   TEXT
);

CREATE TABLE machine_alarms (
  serial   TEXT NOT NULL COLLATE NOCASE,
  code     INTEGER NOT NULL,
  text     TEXT NOT NULL,
  note_id  TEXT,
  PRIMARY KEY (serial, code)
);
CREATE INDEX machine_alarms_note ON machine_alarms (note_id);

-- A procedure from the machine's manual, shown as the manual's own pages (pictures in storage
-- under howto/<serial>/pNNNN.jpg).
CREATE TABLE machine_howtos (
  id        TEXT PRIMARY KEY,
  serial    TEXT NOT NULL COLLATE NOCASE,
  title     TEXT NOT NULL,
  area      TEXT NOT NULL,
  skills    TEXT,
  page_from INTEGER NOT NULL,
  page_to   INTEGER NOT NULL,
  sort      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX machine_howtos_serial ON machine_howtos (serial, sort);

-- What is published for a machine, and when.
CREATE TABLE machine_content (
  serial       TEXT PRIMARY KEY COLLATE NOCASE,
  alarms       INTEGER NOT NULL DEFAULT 0,
  howtos       INTEGER NOT NULL DEFAULT 0,
  lang         TEXT,
  published_at TEXT NOT NULL
);

-- A person's own training record.
CREATE TABLE lessons_done (
  user_id  TEXT NOT NULL REFERENCES users(id),
  howto_id TEXT NOT NULL,
  done_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, howto_id)
);
CREATE TABLE training_checks (
  user_id   TEXT NOT NULL REFERENCES users(id),
  serial    TEXT NOT NULL COLLATE NOCASE,
  track     TEXT NOT NULL CHECK (track IN ('operator','maintenance')),
  attempts  INTEGER NOT NULL DEFAULT 0,
  score     INTEGER,
  total     INTEGER,
  passed_at TEXT,
  PRIMARY KEY (user_id, serial, track)
);
