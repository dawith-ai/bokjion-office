-- 화면을 닫아도 오는 알림. 열쇠는 이 서버의 것 하나이고, 기기는 직원이 켠 브라우저마다 한 줄이다.
CREATE TABLE selfhost_push_keys (
  id INTEGER PRIMARY KEY CHECK (id=1),
  public_key TEXT NOT NULL,
  private_key TEXT NOT NULL
) STRICT;
CREATE TABLE selfhost_push_devices (
  endpoint TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES selfhost_accounts(id) ON DELETE CASCADE,
  session BLOB,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  since TEXT NOT NULL,
  seen_at INTEGER NOT NULL
) STRICT;
CREATE INDEX selfhost_push_devices_account ON selfhost_push_devices(account_id);
-- 로그아웃하면 그 기기의 알림도 멈춘다. 시간이 다 되어 끝난 로그인은 그대로 둔다.
CREATE TRIGGER selfhost_push_logout AFTER DELETE ON selfhost_sessions
WHEN OLD.expires_at > CAST(strftime('%s','now') AS INTEGER) * 1000
BEGIN DELETE FROM selfhost_push_devices WHERE session=OLD.token_hash; END;
-- 비밀번호를 바꾸면 로그인이 이미 끝난 기기까지 모두 멈춘다. 잃어버린 휴대폰으로 소식이 가지 않게 한다.
CREATE TRIGGER selfhost_push_password AFTER UPDATE OF password_hash ON selfhost_accounts
BEGIN DELETE FROM selfhost_push_devices WHERE account_id=NEW.id; END;
