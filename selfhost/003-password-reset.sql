CREATE TABLE selfhost_reset_tokens (
  token_hash BLOB PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES selfhost_accounts(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES selfhost_accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;
