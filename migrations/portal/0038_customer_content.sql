-- What a person at Ronchi decided about one piece of manual content for customers (Aaron's plan,
-- approved 2026-11-30): alarm help and how-tos about live electrical work, passwords or parameter
-- changes stay Ronchi only until someone approves that entry. A decision is kept by the help page's
-- id (kind 'note') or by the manual's block name (kind 'howto'), so one approval covers the same
-- page on every machine and survives the manuals being loaded again.
CREATE TABLE customer_decisions (
  kind    TEXT NOT NULL CHECK (kind IN ('note','howto')),
  key     TEXT NOT NULL,
  ok      INTEGER NOT NULL,                  -- 1 customers may see it, 0 keep it Ronchi only
  user_id TEXT REFERENCES users(id),
  at      TEXT NOT NULL,
  PRIMARY KEY (kind, key)
);
