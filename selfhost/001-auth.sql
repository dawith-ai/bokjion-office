CREATE TABLE selfhost_accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  salt BLOB NOT NULL,
  password_hash BLOB NOT NULL
) STRICT;

CREATE TABLE selfhost_sessions (
  token_hash BLOB PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES selfhost_accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX selfhost_sessions_account ON selfhost_sessions(account_id);
CREATE INDEX selfhost_sessions_expiry ON selfhost_sessions(expires_at);
