import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { transaction } from './database.mjs';

const derive = promisify(scrypt);
const scryptOptions = { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const sessionSeconds = 8 * 60 * 60;
const signupMilliseconds = 7 * 24 * 60 * 60 * 1000;
const dummySalt = randomBytes(16);
const dummyHash = Buffer.alloc(64);

const hashPassword = (password, salt) => derive(password, salt, 64, scryptOptions);
const hashToken = token => createHash('sha256').update(token).digest();
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return email;
  return null;
}

function validPassword(password) {
  return typeof password === 'string' && password.length >= 12 && Buffer.byteLength(password) <= 1024;
}

export async function createAccount(sqlite, email, name, password) {
  email = normalizeEmail(email);
  name = name.trim();
  if (!email || !name || name.length > 80) throw new Error('Enter a valid email and a name of 1–80 characters.');
  if (!validPassword(password)) throw new Error('Use a password of at least 12 characters and at most 1024 bytes.');
  const salt = randomBytes(16);
  const passwordHash = await hashPassword(password, salt);
  const id = randomUUID();
  const saved = sqlite.prepare('INSERT OR IGNORE INTO selfhost_accounts VALUES (?,?,?,?,?)')
    .run(id, email, name, salt, passwordHash);
  if (!saved.changes) throw new Error('An account already uses that email.');
  return { id, email, name };
}

export function accountCount(sqlite) {
  return sqlite.prepare('SELECT COUNT(*) AS n FROM selfhost_accounts').get().n;
}

// Browser forms: Korean messages with an HTTP status, unlike the CLI functions.
function checkForm(name, password) {
  name = typeof name === 'string' ? name.trim() : '';
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) fail(400, '이름을 1~80자로 입력해 주세요.');
  checkPassword(password);
  return name;
}
function checkPassword(password) {
  if (!validPassword(password)) fail(400, '비밀번호는 12자 이상으로 입력해 주세요. 너무 긴 비밀번호는 쓸 수 없습니다.');
}

// Returns null when any account exists, including one created while scrypt ran.
export async function createFirstAccount(sqlite, email, name, password) {
  email = normalizeEmail(email);
  if (!email) fail(400, '이메일을 확인해 주세요.');
  name = checkForm(name, password);
  if (accountCount(sqlite)) return null;
  const salt = randomBytes(16);
  const passwordHash = await hashPassword(password, salt);
  const id = randomUUID();
  const saved = sqlite.prepare(`INSERT INTO selfhost_accounts(id,email,name,salt,password_hash)
    SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM selfhost_accounts)`).run(id, email, name, salt, passwordHash);
  return saved.changes ? { id, email, name, password_hash: passwordHash } : null;
}

// A link lets its holder become `email` on this server, so its creator must be
// an administrator of an organization that invites that address, and of every
// organization that does. Otherwise anyone could create an organization, invite
// a colleague's address there, and collect that colleague's real invitation.
const administers = creator => `EXISTS(SELECT 1 FROM members m
  WHERE m.org_id=i.org_id AND m.user_id=${creator} AND m.role='admin')`;
const invitedBy = (email, creator) =>
  `EXISTS(SELECT 1 FROM invitations i WHERE i.email=${email} AND ${administers(creator)})`;
const invitedElsewhere = (email, creator) =>
  `EXISTS(SELECT 1 FROM invitations i WHERE i.email=${email} AND NOT ${administers(creator)})`;
// Rechecked on use: canceling the invitation also disables its link.
const usableToken = `token_hash=? AND used_at IS NULL AND expires_at>?
  AND ${invitedBy('selfhost_signup_tokens.email', 'selfhost_signup_tokens.created_by')}
  AND NOT ${invitedElsewhere('selfhost_signup_tokens.email', 'selfhost_signup_tokens.created_by')}
  AND NOT EXISTS(SELECT 1 FROM selfhost_accounts a WHERE a.email=selfhost_signup_tokens.email)`;
const signupTokenHash = token =>
  typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? hashToken(token) : null;

export function createSignupToken(sqlite, email, createdBy) {
  email = normalizeEmail(email);
  return transaction(sqlite, () => {
    const state = sqlite.prepare(`SELECT ${invitedBy('?1', '?2')} AS invited, ${invitedElsewhere('?1', '?2')} AS elsewhere,
      EXISTS(SELECT 1 FROM selfhost_accounts WHERE email=?1) AS registered`).get(email, createdBy);
    if (!state.invited) fail(403, '이 이메일로 등록한 초대가 없습니다.');
    if (state.registered) fail(409, '이미 계정이 있는 이메일입니다. 로그인하면 받은 초대가 보입니다.');
    if (state.elsewhere) fail(409, '이 이메일은 가입 링크를 만들 수 없습니다. 서버 관리자에게 계정 생성을 요청해 주세요.');
    const now = Date.now();
    const token = randomBytes(32).toString('base64url');
    const expiresAt = now + signupMilliseconds;
    sqlite.prepare('DELETE FROM selfhost_signup_tokens WHERE expires_at<=? OR (email=? AND used_at IS NULL)').run(now, email);
    sqlite.prepare('INSERT INTO selfhost_signup_tokens(token_hash,email,created_by,expires_at) VALUES(?,?,?,?)')
      .run(hashToken(token), email, createdBy, expiresAt);
    return { token, expiresAt };
  });
}

export function signupTokenEmail(sqlite, token) {
  const hash = signupTokenHash(token);
  if (!hash) return null;
  return sqlite.prepare(`SELECT email FROM selfhost_signup_tokens WHERE ${usableToken}`).get(hash, Date.now())?.email ?? null;
}

// Returns null for every unusable link so that callers answer uniformly.
export async function consumeSignupToken(sqlite, token, name, password) {
  if (!signupTokenEmail(sqlite, token)) return null;
  name = checkForm(name, password);
  const salt = randomBytes(16);
  const passwordHash = await hashPassword(password, salt);
  const id = randomUUID();
  return transaction(sqlite, () => {
    const now = Date.now();
    const used = sqlite.prepare(`UPDATE selfhost_signup_tokens SET used_at=? WHERE ${usableToken} RETURNING email`)
      .get(now, signupTokenHash(token), now);
    if (!used) return null;
    sqlite.prepare('INSERT INTO selfhost_accounts(id,email,name,salt,password_hash) VALUES (?,?,?,?,?)')
      .run(id, used.email, name, salt, passwordHash);
    return { id, email: used.email, name, password_hash: passwordHash };
  });
}

const resetMilliseconds = 24 * 60 * 60 * 1000;
// Whoever holds a reset link can sign in as that person, so its creator must
// administer every organization the person works in. Both creation and use are
// written to those organizations' audit logs.
const resettable = (account, creator) => `${account}<>${creator}
  AND EXISTS(SELECT 1 FROM members t WHERE t.user_id=${account} AND t.role<>'retired')
  AND NOT EXISTS(SELECT 1 FROM members t WHERE t.user_id=${account} AND NOT EXISTS(
    SELECT 1 FROM members c WHERE c.org_id=t.org_id AND c.user_id=${creator} AND c.role='admin'))`;
const usableReset = `token_hash=? AND used_at IS NULL AND expires_at>?
  AND ${resettable('selfhost_reset_tokens.account_id', 'selfhost_reset_tokens.created_by')}`;
const logReset = (sqlite, accountId, actorId, action) => sqlite.prepare(`
  INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
  SELECT lower(hex(randomblob(16))),org_id,?,NULL,?,name,? FROM members WHERE user_id=?`)
  .run(actorId, action, new Date().toISOString(), accountId);

export function createResetToken(sqlite, accountId, createdBy) {
  if (typeof accountId !== 'string') fail(400, '직원을 확인해 주세요.');
  return transaction(sqlite, () => {
    if (accountId === createdBy) fail(400, '본인 비밀번호는 비밀번호 변경에서 바꾸세요.');
    if (!sqlite.prepare(`SELECT 1 FROM selfhost_accounts WHERE id=?1 AND ${resettable('?1', '?2')}`).get(accountId, createdBy)) {
      fail(403, '이 직원의 비밀번호를 재설정할 권한이 없습니다.');
    }
    const now = Date.now();
    const token = randomBytes(32).toString('base64url');
    const expiresAt = now + resetMilliseconds;
    sqlite.prepare('DELETE FROM selfhost_reset_tokens WHERE expires_at<=? OR account_id=?').run(now, accountId);
    sqlite.prepare('INSERT INTO selfhost_reset_tokens(token_hash,account_id,created_by,expires_at) VALUES(?,?,?,?)')
      .run(hashToken(token), accountId, createdBy, expiresAt);
    logReset(sqlite, accountId, createdBy, '비밀번호 재설정 링크 발급');
    return { token, expiresAt };
  });
}

export function resetTokenEmail(sqlite, token) {
  const hash = signupTokenHash(token);
  if (!hash) return null;
  return sqlite.prepare(`SELECT (SELECT email FROM selfhost_accounts WHERE id=account_id) AS email
    FROM selfhost_reset_tokens WHERE ${usableReset}`).get(hash, Date.now())?.email ?? null;
}

// Returns null for every unusable link. Ends all of the person's sessions.
export async function consumeResetToken(sqlite, token, password) {
  if (!resetTokenEmail(sqlite, token)) return null;
  checkPassword(password);
  const salt = randomBytes(16);
  const passwordHash = await hashPassword(password, salt);
  return transaction(sqlite, () => {
    const now = Date.now();
    const used = sqlite.prepare(`UPDATE selfhost_reset_tokens SET used_at=? WHERE ${usableReset} RETURNING account_id`)
      .get(now, signupTokenHash(token), now);
    if (!used) return null;
    sqlite.prepare('UPDATE selfhost_accounts SET salt=?,password_hash=? WHERE id=?').run(salt, passwordHash, used.account_id);
    sqlite.prepare('DELETE FROM selfhost_sessions WHERE account_id=?').run(used.account_id);
    logReset(sqlite, used.account_id, used.account_id, '비밀번호 재설정');
    return { id: used.account_id, password_hash: passwordHash };
  });
}

// Revokes every session, including the caller's: issue a new one afterwards.
// Returns null when the current password is wrong or changed meanwhile.
export async function changePassword(sqlite, accountId, current, next) {
  checkPassword(next);
  const account = sqlite.prepare('SELECT salt,password_hash FROM selfhost_accounts WHERE id=?').get(accountId);
  if (!account || !validPassword(current)) return null;
  if (!timingSafeEqual(await hashPassword(current, account.salt), account.password_hash)) return null;
  const salt = randomBytes(16);
  const passwordHash = await hashPassword(next, salt);
  return transaction(sqlite, () => {
    const saved = sqlite.prepare('UPDATE selfhost_accounts SET salt=?,password_hash=? WHERE id=? AND password_hash=?')
      .run(salt, passwordHash, accountId, account.password_hash);
    if (!saved.changes) return null;
    sqlite.prepare('DELETE FROM selfhost_sessions WHERE account_id=?').run(accountId);
    return { id: accountId, password_hash: passwordHash };
  });
}

export async function resetPassword(sqlite, email, password) {
  email = normalizeEmail(email);
  if (!email || !validPassword(password)) throw new Error('Check the email and password length.');
  const salt = randomBytes(16);
  const passwordHash = await hashPassword(password, salt);
  transaction(sqlite, () => {
    const account = sqlite.prepare('UPDATE selfhost_accounts SET salt=?,password_hash=? WHERE email=? RETURNING id')
      .get(salt, passwordHash, email);
    if (!account) throw new Error('Account not found.');
    sqlite.prepare('DELETE FROM selfhost_sessions WHERE account_id=?').run(account.id);
  });
}

export function authService(sqlite, secure) {
  const cookieName = secure ? '__Host-bokjion' : 'bokjion_local';
  const attributes = 'Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '');
  const sessionHash = cookie => {
    const value = cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1);
    return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? hashToken(value) : null;
  };

  // `account` carries the id and the password hash that was just verified or set.
  function startSession(account, cookie) {
    const token = randomBytes(32).toString('base64url');
    const previous = sessionHash(cookie);
    const now = Date.now();
    const inserted = transaction(sqlite, () => {
      sqlite.prepare('DELETE FROM selfhost_sessions WHERE expires_at<=?').run(now);
      // Recheck the credential snapshot in case the operator reset it while scrypt ran.
      const result = sqlite.prepare(`
        INSERT INTO selfhost_sessions
        SELECT ?,id,? FROM selfhost_accounts WHERE id=? AND password_hash=?
      `).run(hashToken(token), now + sessionSeconds * 1000, account.id, account.password_hash);
      if (result.changes && previous) sqlite.prepare('DELETE FROM selfhost_sessions WHERE token_hash=?').run(previous);
      return result.changes;
    });
    return inserted ? `${cookieName}=${token}; ${attributes}; Max-Age=${sessionSeconds}` : null;
  }

  return {
    startSession,
    session: sessionHash,
    user(cookie) {
      const hash = sessionHash(cookie);
      if (!hash) return null;
      return sqlite.prepare(`
        SELECT a.id, a.email, a.name
        FROM selfhost_accounts a JOIN selfhost_sessions s ON s.account_id=a.id
        WHERE s.token_hash=? AND s.expires_at>?
      `).get(hash, Date.now()) ?? null;
    },
    async login(email, password, cookie) {
      if (!validPassword(password)) return null;
      const account = sqlite.prepare('SELECT id,salt,password_hash FROM selfhost_accounts WHERE email=?').get(email);
      const match = timingSafeEqual(await hashPassword(password, account?.salt ?? dummySalt),
        account?.password_hash ?? dummyHash);
      if (!account || !match) return null;
      return startSession(account, cookie);
    },
    logout(cookie) {
      const hash = sessionHash(cookie);
      if (hash) sqlite.prepare('DELETE FROM selfhost_sessions WHERE token_hash=?').run(hash);
      return `${cookieName}=; ${attributes}; Max-Age=0`;
    },
  };
}
