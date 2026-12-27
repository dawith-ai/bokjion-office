import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { backupBeforeUpdate, dailyBackup } from '../selfhost/auto-backup.mjs';
import { createAccount } from '../selfhost/auth.mjs';
import { openDatabase } from '../selfhost/database.mjs';
import { verifyRecoveryFile } from '../selfhost/recovery.mjs';
import { startServer } from '../selfhost/server.mjs';

// Windows는 열린 파일이 있는 폴더를 지우지 못하므로 서버를 먼저 끈다.
const temporary = (t, close = () => {}) => { const root = mkdtempSync(join(tmpdir(), 'bokjion-auto-')); t.after(async () => { await close(); rmSync(root, { recursive: true, force: true }); }); return root; };
const koreaDay = () => new Date(Date.now() + 32400000).toISOString().slice(0, 10);

test('a daily backup waits for data, runs once a day and keeps fourteen plus manual files', async t => {
  const folder = join(temporary(t), 'backups'), path = join(folder, '..', 'office.sqlite');
  openDatabase(path).close();
  let ready = false;
  const guard = dailyBackup({ path, folder, ready: () => ready });
  t.after(guard.stop);
  await guard.tick();
  assert.deepEqual(guard.status(), { last: null, count: 0, folder, error: '' });
  ready = true;
  await guard.tick();
  assert.equal(guard.status().last, koreaDay());
  assert.equal(verifyRecoveryFile(join(folder, `auto-${koreaDay()}.sqlite`)).current, true);
  rmSync(join(folder, `auto-${koreaDay()}.sqlite`));
  for (let i = 1; i <= 16; i++) writeFileSync(join(folder, `auto-2025-01-${String(i).padStart(2, '0')}.sqlite`), '');
  writeFileSync(join(folder, 'my-backup.sqlite'), '');
  await guard.tick();
  assert.equal(guard.status().count, 14);
  assert.ok(existsSync(join(folder, 'my-backup.sqlite')) && !existsSync(join(folder, 'auto-2025-01-03.sqlite')) && existsSync(join(folder, 'auto-2025-01-04.sqlite')));
});

test('a failed backup is reported and removes nothing', async t => {
  const root = temporary(t), folder = join(root, 'blocked');
  writeFileSync(folder, 'a file where the folder should be');
  openDatabase(join(root, 'office.sqlite')).close();
  const guard = dailyBackup({ path: join(root, 'office.sqlite'), folder, ready: () => true });
  t.after(guard.stop);
  const quiet = console.error; console.error = () => {};
  try { await guard.tick(); } finally { console.error = quiet; }
  assert.match(guard.status().error, /디스크 공간/);
});

test('an older database is saved before its structure changes', async t => {
  const root = temporary(t), path = join(root, 'office.sqlite'), folder = join(root, 'backups');
  assert.equal(await backupBeforeUpdate(path, folder), null);
  const sqlite = openDatabase(path);
  sqlite.exec("DROP TABLE pay_slips; DROP TABLE pay_months; DROP TABLE pay_profiles; DROP TABLE pay_rates; DROP TABLE approval_lines; DROP TABLE document_cooperators; DROP TRIGGER acc_closed_journal_insert; DROP TRIGGER acc_closed_journal_update; DROP TRIGGER acc_closed_journal_delete; DROP TABLE bank_accounts; DROP TABLE bank_openings; DROP TABLE entry_banks; DROP TABLE bank_transfers; DROP TABLE parties; DROP TABLE account_charts; DROP TABLE account_codes; DROP TABLE fund_classes; DROP TABLE account_closures; DROP TABLE received_letters; DROP TABLE sent_letters; DROP TABLE announcements; DROP TABLE announcement_reads; DROP TABLE approval_delegations; DROP TABLE member_hires; DROP TABLE work_rosters; DROP TABLE ledger_openings; DROP TABLE income_budgets; DROP TABLE member_stamps; DROP TABLE leave_notices; DROP TABLE calendar_events; DROP TRIGGER hr_closed_leave_cancel_update; DROP TABLE leave_cancellations; DROP TABLE leave_details; DELETE FROM selfhost_migrations WHERE name LIKE 'office/0013%' OR name LIKE 'office/0014%' OR name LIKE 'office/0015%' OR name LIKE 'office/0016%' OR name LIKE 'office/0017%' OR name LIKE 'office/0018%' OR name LIKE 'office/0019%' OR name LIKE 'office/0020%' OR name LIKE 'office/0021%'; DROP INDEX hr_doc; CREATE UNIQUE INDEX `hr_doc` ON `hr_requests` (`org_id`,`doc_id`)");
  sqlite.close();
  const saved = await backupBeforeUpdate(path, folder);
  assert.equal(verifyRecoveryFile(saved).current, false);
  openDatabase(path).close();
  assert.equal(await backupBeforeUpdate(path, folder), null);
});

test('the setup code file exists only until the first account, and backup status is for the manager', async t => {
  let server;
  const root = temporary(t, () => new Promise(done => server.close(done))), path = join(root, 'data', 'office.sqlite'), code = join(root, 'data', 'setup-code.txt');
  // 다시 켜도 같은 코드를 쓰고, 설치 도우미가 미리 넣은 코드도 받는다. 모양이 틀린 코드는 새로 만든다.
  const boot = async () => { const s = await startServer({ path, port: 0, backups: true }); server = s.server; return s; };
  const stop = () => new Promise(done => server.close(done));
  const first = (await boot()).setupCode; await stop();
  assert.equal((await boot()).setupCode, first); await stop();
  writeFileSync(code, 'ABCD-2345\n');
  assert.equal((await boot()).setupCode, 'ABCD2345'); await stop();
  writeFileSync(code, '1234\n');
  const { url, setupCode } = await boot();
  assert.match(setupCode, /^[A-HJKMNP-Z2-9]{8}$/);
  assert.equal(readFileSync(code, 'utf8').replace(/\W/g, ''), setupCode);
  const post = (route, body) => fetch(url + route, { method: 'POST', redirect: 'manual', headers: { origin: url }, body: new URLSearchParams(body) });
  const secret = 'test only secret phrase';
  const made = await post('/auth/setup', { code: setupCode, org: '기관', email: 'a@example.org', name: '관리자', password: secret, password2: secret });
  assert.equal(made.status, 303);
  assert.equal(existsSync(code), false);
  const sqlite = new DatabaseSync(path, { timeout: 5000 });
  await createAccount(sqlite, 'b@example.org', '외부인', secret); sqlite.close();
  const other = (await post('/auth/login', { email: 'b@example.org', password: secret })).headers.get('set-cookie').split(';')[0];
  const status = cookie => fetch(url + '/auth/backup', { headers: cookie ? { cookie } : {} });
  assert.deepEqual([(await status()).status, (await status(other)).status], [401, 403]);
  const mine = await (await status(made.headers.get('set-cookie').split(';')[0])).json();
  assert.equal(mine.supported, true);
  assert.equal(mine.folder, join(root, 'data', 'backups'));
  assert.deepEqual(readdirSync(join(root, 'data')).filter(x => x.includes('setup')), []);
});

test('the server starts again after dying in the middle of a write', async t => {
  const path = join(temporary(t), 'office.sqlite');
  openDatabase(path).close();
  spawnSync(process.execPath, ['-e', `const { DatabaseSync } = require('node:sqlite'), d = new DatabaseSync(process.argv[1]);
    d.exec('PRAGMA cache_size=1; BEGIN; CREATE TABLE half(x)');
    for (let i = 0; i < 2000; i++) d.prepare('INSERT INTO half VALUES(?)').run('y'.repeat(900));
    process.kill(process.pid, 'SIGKILL')`, path]);
  assert.ok(existsSync(path + '-journal'));
  const { server } = await startServer({ path, port: 0, backups: true });
  await new Promise(done => server.close(done));
  const sqlite = new DatabaseSync(path);
  assert.equal(sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE name='half'").get(), undefined);
  sqlite.close();
});
