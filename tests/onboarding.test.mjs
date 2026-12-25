import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import vm from 'node:vm';
import { createAccount, consumeSignupToken, createSignupToken } from '../selfhost/auth.mjs';
import { migrationFiles, openDatabase } from '../selfhost/database.mjs';
import { createRecoveryBackup, restoreRecoveryBackup, verifyRecoveryFile } from '../selfhost/recovery.mjs';
import { startServer } from '../selfhost/server.mjs';

const password = 'test only secret phrase';
const at = '2026-01-01T00:00:00.000Z';

async function office(run, prepare) {
  const root = await mkdtemp(join(tmpdir(), 'welfare-onboarding-'));
  const path = join(root, 'office.sqlite');
  const db = openDatabase(path);
  await prepare?.(db);
  const instance = await startServer({ path, port: 0 });
  const { url } = instance;
  const app = (route, options = {}) => fetch(url + route, { ...options, redirect: 'manual' });
  const post = (route, form, cookie, origin = url) => app(route, {
    method: 'POST', headers: { origin, ...(cookie ? { cookie } : {}) }, body: new URLSearchParams(form),
  });
  const postJson = (route, body, cookie, origin = url) => app(route, {
    method: 'POST', headers: { origin, 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const cookieOf = response => response.headers.get('set-cookie')?.split(';')[0];
  const login = async (email, secret = password) => cookieOf(await post('/auth/login', { email, password: secret }));
  try {
    await run({ ...instance, db, app, post, postJson, cookieOf, login });
  } finally {
    await new Promise(resolve => instance.server.close(resolve));
    db.close();
    await rm(root, { recursive: true, force: true });
  }
}
const setupForm = (code, extra) => ({ code, email: 'first@example.org', name: '첫 관리자', password, password2: password, ...extra });

test('first-run setup: code, escaping, attempt limit and closing', async () => {
  await office(async ({ db, app, post, setupCode, cookieOf }) => {
    assert.match(setupCode, /^[A-HJ-KM-NP-Z2-9]{8}$/);
    assert.match(await (await app('/auth/login')).text(), /첫 관리자 계정 만들기/);
    const blank = await app('/auth/setup');
    assert.equal(blank.status, 200);
    assert.doesNotMatch(await blank.text(), new RegExp(setupCode));
    assert.equal((await post('/auth/setup', setupForm(setupCode), null, 'https://other.invalid')).status, 403);

    const mismatch = await post('/auth/setup', setupForm(setupCode, { password2: 'x', name: '"><script>x</script>' }));
    assert.equal(mismatch.status, 400);
    const html = await mismatch.text();
    assert.match(html, /비밀번호가 서로 다릅니다\./);
    assert.match(html, /&quot;&gt;&lt;script&gt;/);
    assert.doesNotMatch(html, /<script/);

    assert.equal((await post('/auth/setup', setupForm('WRONG222'))).status, 401);
    assert.equal((await post('/auth/setup', setupForm(''))).status, 401);
    assert.equal((await post('/auth/setup', setupForm(setupCode, { password: 'short', password2: 'short' }))).status, 400);
    const typed = ` ${setupCode.slice(0, 4)}-${setupCode.slice(4)}`.toLowerCase();
    const done = await post('/auth/setup', setupForm(typed));
    assert.equal(done.status, 303);
    assert.equal(done.headers.get('location'), '/office/index.html');
    assert.equal((await app('/api/office', { headers: { cookie: cookieOf(done) } })).status, 200);

    assert.equal((await app('/auth/setup')).headers.get('location'), '/auth/login');
    assert.equal((await post('/auth/setup', setupForm(setupCode, { email: 'b@example.org' }))).status, 409);
    assert.doesNotMatch(await (await app('/auth/login')).text(), /첫 관리자 계정 만들기/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM selfhost_accounts').get().n, 1);
  });

  await office(async ({ post, setupCode }) => {
    for (let i = 0; i < 5; i++) assert.equal((await post('/auth/setup', setupForm('WRONG222'))).status, 401);
    assert.equal((await post('/auth/setup', setupForm(setupCode))).status, 429);
  });
});

test('setup creates one account under concurrency and never opens on a server with accounts', async () => {
  await office(async ({ db, post, setupCode }) => {
    const results = await Promise.all(['a', 'b'].map(x =>
      post('/auth/setup', setupForm(setupCode, { email: x + '@example.org' }))));
    assert.deepEqual(results.map(r => r.status).sort(), [303, 409]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM selfhost_accounts').get().n, 1);
  });
  // An account made from the CLI while the server is running also closes setup.
  await office(async ({ db, app, post, setupCode }) => {
    await createAccount(db, 'cli@example.org', 'CLI', password);
    assert.equal((await app('/auth/setup')).status, 303);
    assert.equal((await post('/auth/setup', setupForm(setupCode))).status, 409);
  });
  await office(async ({ setupCode, app }) => {
    assert.equal(setupCode, null);
    assert.equal((await app('/auth/setup')).status, 303);
  }, db => createAccount(db, 'cli@example.org', 'CLI', password));
});

test('invite links: permission, hash at rest, single use, expiry, reissue and sign-up', async () => {
  await office(async ({ db, url, app, post, postJson, cookieOf, login }) => {
    const admin = await login('admin@example.org');
    const rival = await login('rival@example.org');
    const officeAction = (cookie, org, body) => postJson('/api/office' + (org ? '?org=' + org : ''), body, cookie);
    const { id: org } = await (await officeAction(admin, '', { action: 'create_org', name: '기관' })).json();
    const { id: other } = await (await officeAction(rival, '', { action: 'create_org', name: '다른 기관' })).json();
    const invite = (cookie, id, email) => officeAction(cookie, id, { action: 'invite', email, role: 'staff' });
    const link = (email, cookie = admin, origin) => postJson('/auth/invite-link', { email }, cookie, origin);
    const tokenOf = async response => {
      assert.equal(response.status, 201);
      const body = await response.json();
      assert.ok(body.url.startsWith(url + '/auth/signup?token='));
      assert.ok(Math.abs(Date.parse(body.expiresAt) - Date.now() - 7 * 86400_000) < 60_000);
      return new URL(body.url).searchParams.get('token');
    };
    const signup = (token, extra) => post('/auth/signup', { token, name: '직원', password, password2: password, ...extra });

    assert.equal((await app('/auth/invite-link')).status, 401);
    assert.equal((await postJson('/auth/invite-link', { email: 'x@example.org' })).status, 401);
    assert.deepEqual(await (await app('/auth/invite-link', { headers: { cookie: admin } })).json(), { supported: true });
    assert.equal((await app('/auth/invite-link', { method: 'DELETE', headers: { cookie: admin } })).status, 405);
    assert.equal((await link('worker@example.org')).status, 403);
    assert.equal((await link({ $: 1 })).status, 403);
    // An uninvited address answers the same whether or not it has an account.
    assert.equal((await link('rival@example.org')).status, 403);

    await invite(admin, org, 'worker@example.org');
    assert.equal((await link('worker@example.org', rival)).status, 403);
    assert.equal((await link('worker@example.org', admin, 'https://other.invalid')).status, 403);
    await invite(admin, org, 'rival@example.org');
    assert.equal((await link('rival@example.org')).status, 409);

    const first = await tokenOf(await link('Worker@Example.org'));
    const second = await tokenOf(await link('worker@example.org'));
    const rows = db.prepare('SELECT * FROM selfhost_signup_tokens').all();
    assert.equal(rows.length, 1);
    assert.deepEqual(Buffer.from(rows[0].token_hash), createHash('sha256').update(second).digest());
    assert.ok(!JSON.stringify(rows).includes(second));
    assert.equal((await app('/auth/signup?token=' + first)).status, 410);
    assert.equal((await app('/auth/signup')).status, 410);
    assert.equal((await signup(first)).status, 410);

    const form = await app('/auth/signup?token=' + second);
    assert.equal(form.status, 200);
    assert.equal(form.headers.get('referrer-policy'), 'strict-origin');
    assert.equal(form.headers.get('cache-control'), 'no-store');
    assert.match(await form.text(), /value="worker@example\.org" readonly/);
    assert.equal((await signup(second, { password2: 'different phrase' })).status, 400);
    assert.equal((await signup(second, { name: ' ' })).status, 400);
    assert.equal((await post('/auth/signup', { token: second, name: 'x', password, password2: password }, null, 'https://other.invalid')).status, 403);

    // Expired, then valid again.
    const expires = db.prepare('SELECT expires_at FROM selfhost_signup_tokens').get().expires_at;
    db.prepare('UPDATE selfhost_signup_tokens SET expires_at=?').run(Date.now() - 1);
    assert.equal((await signup(second)).status, 410);
    db.prepare('UPDATE selfhost_signup_tokens SET expires_at=?').run(expires);

    // Another organization's pending invitation must not be collected through this link.
    await invite(rival, other, 'worker@example.org');
    assert.equal((await signup(second)).status, 410);
    assert.equal((await link('worker@example.org')).status, 409);
    await officeAction(rival, other, { action: 'revoke', email: 'worker@example.org' });

    // Canceling the invitation disables the link.
    await officeAction(admin, org, { action: 'revoke', email: 'worker@example.org' });
    assert.equal((await app('/auth/signup?token=' + second)).status, 410);
    await invite(admin, org, 'worker@example.org');

    const results = await Promise.all([signup(second), signup(second)]);
    assert.deepEqual(results.map(r => r.status).sort(), [303, 410]);
    const worker = cookieOf(results.find(r => r.status === 303));
    const mine = await (await app('/api/office', { headers: { cookie: worker } })).json();
    assert.equal(mine.user.email, 'worker@example.org');
    assert.equal(mine.invitations[0].org_id, org);
    assert.equal((await signup(second)).status, 410);
    assert.equal((await link('worker@example.org')).status, 409);

    let last;
    for (let i = 0; i < 31; i++) last = await link('nobody@example.org');
    assert.equal(last.status, 429);
    assert.ok((await last.json()).error);
  }, async db => {
    await createAccount(db, 'admin@example.org', '관리자', password);
    await createAccount(db, 'rival@example.org', '다른 관리자', password);
  });
});

test('changing the password revokes other sessions, rotates this one and is rate limited', async () => {
  await office(async ({ app, post, cookieOf, login }) => {
    const here = await login('admin@example.org');
    const elsewhere = await login('admin@example.org');
    const next = 'changed test secret phrase';
    const status = async cookie => (await app('/api/office', { headers: { cookie } })).status;
    const change = (extra, cookie = here, origin) =>
      post('/auth/password', { current: password, password: next, password2: next, ...extra }, cookie, origin);

    assert.equal((await app('/auth/password')).headers.get('location'), '/auth/login');
    assert.equal((await change({}, null)).headers.get('location'), '/auth/login');
    assert.equal((await app('/auth/password', { headers: { cookie: here } })).status, 200);
    assert.equal((await change({}, here, 'https://other.invalid')).status, 403);
    assert.equal((await change({ password2: 'other' })).status, 400);
    assert.equal((await change({ password: 'short', password2: 'short' })).status, 400);
    assert.equal((await change({ current: 'wrong test secret phrase' })).status, 401);
    assert.equal(await status(elsewhere), 200);

    const changed = await change();
    assert.equal(changed.status, 200);
    assert.match(await changed.text(), /비밀번호를 변경했습니다\./);
    const rotated = cookieOf(changed);
    assert.equal(await status(rotated), 200);
    assert.equal(await status(here), 401);
    assert.equal(await status(elsewhere), 401);
    assert.equal(await login('admin@example.org'), undefined);
    assert.ok(await login('admin@example.org', next));

    for (let i = 0; i < 2; i++) assert.equal((await change({}, rotated)).status, 401);
    assert.equal((await change({ current: next }, rotated)).status, 429);
  }, db => createAccount(db, 'admin@example.org', '관리자', password));
});

test('a v0.17 backup without the onboarding migration restores, and restored links are dead', async () => {
  const root = await mkdtemp(join(tmpdir(), 'welfare-v017-'));
  const [old, saved, restored, current, saved2, restored2, partial] =
    ['old', 'saved', 'restored', 'current', 'saved2', 'restored2', 'partial'].map(name => join(root, name + '.sqlite'));
  const build = async (path, names) => {
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE IF NOT EXISTS selfhost_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)');
    for (const [name, file] of migrationFiles().filter(([name]) => names(name))) {
      const source = await readFile(file, 'utf8');
      db.exec(source);
      db.prepare('INSERT INTO selfhost_migrations VALUES(?,?)')
        .run(name, createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex'));
    }
    return db;
  };
  try {
    const v017 = name => /^office\/000[0-7]_/.test(name);
    const db = await build(old, name => v017(name) || name === 'selfhost/001-auth.sql');
    await createAccount(db, 'old@example.org', '기존', password);
    db.close();
    assert.equal((await createRecoveryBackup(old, saved)).current, false);
    assert.equal((await restoreRecoveryBackup(saved, restored)).current, true);
    const check = new DatabaseSync(restored, { readOnly: true });
    assert.equal(check.prepare('SELECT email FROM selfhost_accounts').get().email, 'old@example.org');
    assert.equal(check.prepare('SELECT COUNT(*) AS n FROM selfhost_signup_tokens').get().n, 0);
    check.close();

    (await build(partial, v017)).close();
    assert.throws(() => verifyRecoveryFile(partial), /migration ledger/);

    const live = openDatabase(current);
    const { id } = await createAccount(live, 'a@example.org', '관리자', password);
    live.prepare('INSERT INTO organizations VALUES(?,?,?)').run('org', '기관', at);
    live.prepare('INSERT INTO members VALUES(?,?,?,?,?)').run('org', id, 'a@example.org', '관리자', 'admin');
    live.prepare('INSERT INTO invitations VALUES(?,?,?,?)').run('org', 'new@example.org', 'staff', at);
    const { token } = createSignupToken(live, 'new@example.org', id);
    live.close();
    await createRecoveryBackup(current, saved2);
    await restoreRecoveryBackup(saved2, restored2);
    const after = openDatabase(restored2);
    assert.equal(await consumeSignupToken(after, token, '직원', password), null);
    after.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('invite-link.js: support check, escaping, copy and manual fallback', async () => {
  const source = await readFile(new URL('../public/office/invite-link.js', import.meta.url), 'utf8');
  const said = [], copied = [], inserted = [];
  let allowCopy = true;
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const context = vm.createContext({
    esc: x => String(x ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`),
    say: x => said.push(x), confirm: () => true, busy: false, load: async () => {},
    api: async body => { assert.equal(body.action, 'member_retire'); return { ok: true, ownedProjects: 2 }; },
    roles: { staff: '일반 직원', manager: '결재 관리자', finance: '회계 담당' }, data: { user: { id: 'me' } },
    fetch: async (_, options) => ({ ok: !!options, json: async () => ({ url: 'https://x.test/l' }) }),
    navigator: { clipboard: { writeText: async x => { if (!allowCopy) throw new Error(); copied.push(x); } } },
  });
  vm.runInContext(source, context);
  assert.equal(await context.inviteLinkSupported(), false);
  assert.doesNotMatch(context.inviteLinkButton('"><b>@x.y'), /<b>/);
  for (const m of [{ user_id: 'me', role: 'staff' }, { user_id: 'a', role: 'admin' }, { user_id: 'b', role: 'retired' }]) {
    assert.equal(context.retireButton(m), '');
  }
  assert.match(context.retireButton({ user_id: 'c', role: 'staff', name: 'C' }), /퇴직 처리/);
  assert.equal(context.restoreForm({ role: 'staff' }), '');
  assert.match(context.restoreForm({ user_id: 'b', role: 'retired', name: 'B' }), /data-action="member_restore"/);
  const button = {
    dataset: { inviteLink: 'a@b.c' }, insertAdjacentHTML: (_, html) => inserted.push(html),
    nextElementSibling: { matches: () => false, focus() {}, select() {} },
  };
  assert.equal(context.inviteLinkClick({ dataset: {} }), false);
  assert.equal(context.inviteLinkClick(button), true);
  await flush();
  assert.deepEqual(copied, ['https://x.test/l']);
  assert.match(said.at(-1), /^가입 링크를 복사했습니다/);
  allowCopy = false;
  context.inviteLinkClick(button);
  await flush();
  assert.match(inserted[0], /readonly/);
  assert.equal(context.lifecycleClick({ dataset: { memberRetire: 'c', role: 'staff', name: 'C' } }), true);
  await flush();
  assert.match(said.at(-1), /담당 사업이 2개/);
});
