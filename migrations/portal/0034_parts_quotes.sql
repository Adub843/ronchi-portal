-- Parts quotes started by staff from the parts catalog (routes/parts-quotes.ts).
-- A person right-clicks a part and picks "Add to quote". The first part starts a draft; the next ones
-- go to the same draft (the person's current one). Drafts stay until their owner deletes them. Sending
-- hands the quote to the people who handle quote requests (quotes.manage), who price it outside the
-- portal and contact the customer. No dollar amounts are stored here.
CREATE TABLE parts_quotes (
  id          TEXT PRIMARY KEY,
  number      TEXT NOT NULL UNIQUE,             -- PQ-000123-ABC
  user_id     TEXT NOT NULL REFERENCES users(id),
  title       TEXT NOT NULL,
  customer    TEXT,
  machine     TEXT,                             -- machine number the parts are for
  notes       TEXT,
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','received','quoted','closed')),
  current     INTEGER NOT NULL DEFAULT 0,       -- 1 = "Add to quote" goes here; at most one per person
  sent_at     TEXT,
  handled_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX parts_quotes_user ON parts_quotes (user_id, status, updated_at);
CREATE INDEX parts_quotes_status ON parts_quotes (status, sent_at);

CREATE TABLE parts_quote_lines (
  id          TEXT PRIMARY KEY,
  quote_id    TEXT NOT NULL REFERENCES parts_quotes(id) ON DELETE CASCADE,
  code        TEXT NOT NULL COLLATE NOCASE,
  name        TEXT,
  qty         REAL NOT NULL CHECK (qty > 0),
  machine     TEXT,                             -- machine number of the list the part was picked from
  sheet_id    TEXT,                             -- parts list it was picked from, for a link back
  sheet_title TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX parts_quote_lines_quote ON parts_quote_lines (quote_id, created_at);
-- One row per part on a quote: adding the same part again raises its quantity.
CREATE UNIQUE INDEX parts_quote_lines_code ON parts_quote_lines (quote_id, code);

-- Quote requests go to scheduling (Meagan) from now on. The built-in role gets quotes.manage in code;
-- this covers a scheduling role whose switches were saved in Settings, which code defaults don't reach.
UPDATE roles SET perms = json_insert(perms, '$[#]', 'quotes.manage')
 WHERE id = 'scheduling' AND json_valid(perms)
   AND NOT EXISTS (SELECT 1 FROM json_each(roles.perms) WHERE value = 'quotes.manage');
