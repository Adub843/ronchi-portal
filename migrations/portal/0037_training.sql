-- Training built from the machine manuals (Aaron, 2026-11-29, approved 2026-11-30): an operator
-- course and a maintenance course per machine, made of that machine's how-tos, with a check drawn
-- from its alarm help and a sign-off sheet to print. The courses themselves are not stored: they
-- follow machine_howtos and machine_alarms. Only what each person has done is kept here.

CREATE TABLE training_lessons_done (
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  howto_id TEXT NOT NULL,                       -- machine_howtos.id (stable: hash of machine number and topic)
  done_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, howto_id)
);

CREATE TABLE training_checks (
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  serial    TEXT NOT NULL COLLATE NOCASE,
  track     TEXT NOT NULL CHECK (track IN ('operator','maintenance')),
  attempts  INTEGER NOT NULL DEFAULT 0,         -- also picks the next set of questions
  score     INTEGER,                            -- best result so far
  total     INTEGER,
  passed_at TEXT,
  PRIMARY KEY (user_id, serial, track)
);
