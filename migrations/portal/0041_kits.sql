-- Engineer kits (Aaron approved the inventory plan 2026-11-30: I3). Each field service engineer's kit is a
-- stock location ("Kit: <name>") with its own list of what should be in it. The stock itself stays in
-- stock_levels like any shelf; these tables only say which locations are kits and what each should hold.
CREATE TABLE stock_kits (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,                          -- whose kit, or what it is called
  location   TEXT NOT NULL COLLATE NOCASE,           -- the stock location that holds it
  user_id    TEXT REFERENCES users(id),              -- the field service engineer, when it is one person's kit
  created_at TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  removed_at TEXT
);
CREATE UNIQUE INDEX stock_kits_location ON stock_kits(location) WHERE removed_at IS NULL;

CREATE TABLE stock_kit_items (
  kit_id    TEXT NOT NULL REFERENCES stock_kits(id),
  part_code TEXT NOT NULL COLLATE NOCASE,
  qty       REAL NOT NULL CHECK (qty > 0),           -- how many should be in the kit
  PRIMARY KEY (kit_id, part_code)
);
