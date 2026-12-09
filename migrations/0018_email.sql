-- Email confirmation and the daily notification summary.
ALTER TABLE users ADD COLUMN email_verified_at INTEGER;
ALTER TABLE users ADD COLUMN digest INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN last_digest_at INTEGER;
ALTER TABLE users ADD COLUMN unsubscribe_token TEXT;

-- Existing accounts count as confirmed but never opted in to email, so summaries start off for them.
UPDATE users SET email_verified_at = unixepoch(), digest = 0, unsubscribe_token = lower(hex(randomblob(16)));
CREATE UNIQUE INDEX idx_users_unsubscribe_token ON users(unsubscribe_token);

CREATE TABLE email_verifications (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_email_verifications_user ON email_verifications(user_id);
