-- Notices (portal check, item 17): a short line for one person when something of theirs changes,
-- such as being put on a job or their parts order moving a step. Shown on Home and as a pop-up.
-- The words are made on screen from the kind and the details, so they follow the reader's language.
CREATE TABLE notices (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL,
  kind       TEXT NOT NULL,          -- job_assigned | order_status | quote_request
  detail     TEXT NOT NULL,          -- JSON with the names and numbers the line needs (never money)
  link       TEXT NOT NULL,          -- the page it opens, e.g. /jobs/<id>
  read_at    TEXT
);
CREATE INDEX notices_user ON notices(user_id, read_at, at);
