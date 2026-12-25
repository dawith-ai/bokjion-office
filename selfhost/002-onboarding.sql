CREATE TABLE selfhost_signup_tokens (
  token_hash BLOB PRIMARY KEY,
  email TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES selfhost_accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;
--> statement-breakpoint
CREATE INDEX selfhost_signup_email ON selfhost_signup_tokens(email);
