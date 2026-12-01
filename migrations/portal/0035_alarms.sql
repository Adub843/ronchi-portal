-- Alarm help from the machine manuals (Aaron, 2026-11-29: "alarm messages ... the cause of that alarm
-- and the solution ... searchable by alarm code, machine number, serial").
--
-- The manuals print a list of alarm numbers per machine, and for groups of alarms a page with the
-- description, the consequence, the possible causes and the procedure. The same page is reused word
-- for word across machines, so it is stored once (alarm_notes) and each machine's alarm points to it.

CREATE TABLE alarm_notes (
  id          TEXT PRIMARY KEY,                 -- hash of the text, made by the loader: the same page on two machines is one row
  title       TEXT,
  description TEXT,
  consequence TEXT,
  causes      TEXT,
  procedure   TEXT,
  customer_ok INTEGER NOT NULL DEFAULT 0,       -- 1 once someone at Ronchi approved it for customers
  updated_at  TEXT NOT NULL
);

CREATE TABLE machine_alarms (
  serial   TEXT NOT NULL COLLATE NOCASE,        -- machine number as the manual is filed, e.g. 4122MB or RA1033
  code     INTEGER NOT NULL,
  text     TEXT NOT NULL,                       -- the message as the manual prints it
  note_id  TEXT REFERENCES alarm_notes(id) ON DELETE SET NULL,
  PRIMARY KEY (serial, code)
);
CREATE INDEX machine_alarms_code ON machine_alarms (code);
CREATE INDEX machine_alarms_note ON machine_alarms (note_id);

-- Which manual a machine's alarm list was read from.
CREATE TABLE alarm_sources (
  serial    TEXT PRIMARY KEY COLLATE NOCASE,
  manual    TEXT,
  loaded_at TEXT NOT NULL
);
