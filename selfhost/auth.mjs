import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { transaction } from './database.mjs';

const derive = promisify(scrypt);
const scryptOptions = { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const sessionSeconds = 8 * 60 * 60;
const dummySalt = randomBytes(16);
const dummyHash = Buffer.alloc(64);

const hashPassword = (password, salt) => derive(password, salt, 64, scryptOptions);
const hashToken = token => createHash('sha256').update(token).digest();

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

  return {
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
    },
    logout(cookie) {
      const hash = sessionHash(cookie);
      if (hash) sqlite.prepare('DELETE FROM selfhost_sessions WHERE token_hash=?').run(hash);
      return `${cookieName}=; ${attributes}; Max-Age=0`;
    },
  };
}
