-- Customers sign in with a username and a password (Aaron, 2026-11-30: approved with the alarm help
-- and training plan), the same way staff do since 2026-11-26. The one-time link from Ronchi America
-- is still how a login starts: the person opens it and chooses their own password. Nobody at Ronchi
-- ever sees or sets it. Passkeys made earlier keep working.
ALTER TABLE users ADD COLUMN username TEXT COLLATE NOCASE;
ALTER TABLE users ADD COLUMN password_hash TEXT;
ALTER TABLE users ADD COLUMN password_set_at TEXT;
ALTER TABLE users ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until TEXT;
ALTER TABLE users ADD COLUMN last_sign_in_at TEXT;
CREATE UNIQUE INDEX users_username ON users(username) WHERE username IS NOT NULL;

-- The username Ronchi America chose for the person the link is for.
ALTER TABLE invites ADD COLUMN username TEXT COLLATE NOCASE;
