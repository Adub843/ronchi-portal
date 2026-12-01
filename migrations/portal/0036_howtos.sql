-- How-tos from the machine manuals (Aaron, 2026-11-29: "how-tos ... from the back of the manuals",
-- approved 2026-11-30). Each named procedure in a machine's manual (switch on, stop, format change,
-- part replacement, ...) is one row, shown as the manual's own pages so the pictures and the
-- lettered call-outs stay with the steps. The page pictures are in R2 under howto/<serial>/pNNNN.jpg.

CREATE TABLE machine_howtos (
  id          TEXT PRIMARY KEY,                 -- hash of machine number and topic, made by the loader
  serial      TEXT NOT NULL COLLATE NOCASE,     -- machine number as the manual is filed
  topic       TEXT NOT NULL,                    -- the manual's own block name, the same across machines
  title       TEXT NOT NULL,
  area        TEXT NOT NULL,                    -- Safety, Use, Format change, Cleaning, Maintenance, Installation, Decommissioning
  skills      TEXT,                             -- who the manual says may do it: Operator, Mechanic, Electrician ...
  page_from   INTEGER NOT NULL,
  page_to     INTEGER NOT NULL,
  body_text   TEXT,                             -- the pages' words, for search only
  sort        INTEGER NOT NULL DEFAULT 0,       -- order in the manual
  customer_ok INTEGER NOT NULL DEFAULT 0        -- 1 once someone at Ronchi approved it for customers
);
CREATE INDEX machine_howtos_serial ON machine_howtos (serial, sort);
CREATE INDEX machine_howtos_topic ON machine_howtos (topic);

-- Which manual a machine's how-tos were read from, and how many page pictures are saved.
CREATE TABLE howto_sources (
  serial    TEXT PRIMARY KEY COLLATE NOCASE,
  manual    TEXT,
  lang      TEXT,
  loaded_at TEXT NOT NULL
);
