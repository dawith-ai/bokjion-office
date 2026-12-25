import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrationFiles, openDatabase } from '../selfhost/database.mjs';
import { authService, createAccount } from '../selfhost/auth.mjs';
import { createRecoveryBackup, restoreRecoveryBackup, verifyRecoveryFile } from '../selfhost/recovery.mjs';

test('verified online WAL snapshot and isolated full recovery preserve records, attachments and login credentials', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bokjion-recovery-'));
  const source = join(root, 'office.sqlite');
  const saved = join(root, 'backup.sqlite');
  const restored = join(root, 'recovered.sqlite');
  const secret = 'recovery test only password';
  const at = new Date().toISOString();
  let live, recovered, snapshot;
  try {
    live = openDatabase(source);
    live.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;');
    const account = await createAccount(live, 'test@example.org', 'Test User', secret);
    const cookie = await authService(live, false).login(account.email, secret);
    assert.ok(cookie);
    live.prepare('INSERT INTO organizations VALUES(?,?,?)').run('org', '복지관', at);
    live.prepare('INSERT INTO members VALUES(?,?,?,?,?)').run('org', account.id, account.email, account.name, 'admin');
    live.prepare('INSERT INTO document_drafts(id,org_id,author_id,title,kind,body,approvers,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run('draft','org',account.id,'제목','일반기안','본문','[]',3,at,at);
    const content = Buffer.from('첨부 내용').toString('base64');
    live.prepare('INSERT INTO document_attachments VALUES(?,?,?,?,?,?,?,?)').run('file','org','draft','원본.txt',Buffer.from('첨부 내용').length,'text/plain',content,at);
    assert.ok(existsSync(source+'-wal'));
    assert.equal((await createRecoveryBackup(source, saved)).current, true);
    assert.equal(verifyRecoveryFile(saved).current, true);
    if (process.platform !== 'win32') assert.equal(statSync(saved).mode & 0o777, 0o600);
    snapshot = new DatabaseSync(saved, { readOnly: true });
    assert.equal(snapshot.prepare('SELECT content FROM document_attachments').get().content, content);
    assert.equal(snapshot.prepare('SELECT count(*) AS n FROM selfhost_sessions').get().n, 1);
    snapshot.close(); snapshot = null;
    // New commits after snapshot must not enter the restored copy.
    live.prepare('UPDATE organizations SET name=? WHERE id=?').run('변경된 기관','org');
    const originalBackup = readFileSync(saved);
    const report = await restoreRecoveryBackup(saved, restored);
    assert.equal(report.sessionsRevoked, true);
    assert.deepEqual(readFileSync(saved), originalBackup);
    recovered = openDatabase(restored);
    assert.equal(recovered.prepare('SELECT name FROM organizations').get().name, '복지관');
    assert.equal(recovered.prepare('SELECT content FROM document_attachments').get().content, content);
    assert.equal(recovered.prepare('SELECT version FROM document_drafts').get().version, 3);
    assert.equal(recovered.prepare('SELECT count(*) AS n FROM selfhost_sessions').get().n, 0);
    const login = authService(recovered,false);
    assert.equal(login.user(cookie), null);
    assert.ok(await login.login(account.email, secret));
    assert.equal(live.prepare('SELECT name FROM organizations').get().name, '변경된 기관');
    assert.ok(authService(live,false).user(cookie));
    await assert.rejects(restoreRecoveryBackup(saved, source), /already exists/);
    await assert.rejects(createRecoveryBackup(source, saved), /already exists/);
    const orphan = join(root, 'orphan.sqlite');
    writeFileSync(orphan+'-wal','x');
    await assert.rejects(restoreRecoveryBackup(saved, orphan), /sidecar already exists/);
    assert.equal(existsSync(orphan), false);
    assert.match(execFileSync(process.execPath, ['selfhost/cli.mjs','verify-backup',saved], {encoding:'utf8'}), /Backup verified/);
  } finally {
    recovered?.close(); snapshot?.close(); live?.close();
    rmSync(root,{recursive:true,force:true});
  }
});

test('recovery refuses corrupted, foreign, tampered, and incompatible files without publishing a destination', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bokjion-recovery-invalid-'));
  const dest = join(root, 'dest.sqlite');
  try {
    const bad = join(root,'bad.sqlite');
    writeFileSync(bad,'not sqlite');
    await assert.rejects(restoreRecoveryBackup(bad,dest));
    assert.equal(existsSync(dest),false);
    const foreign = join(root,'foreign.sqlite');
    const unrelated = new DatabaseSync(foreign);
    unrelated.exec('CREATE TABLE foo(id);');
    unrelated.close();
    await assert.rejects(restoreRecoveryBackup(foreign,dest));
    assert.equal(existsSync(dest),false);
    const tampered = join(root,'tampered.sqlite');
    const db = openDatabase(tampered);
    db.exec('CREATE TABLE unexpected(id);');
    db.close();
    await assert.rejects(restoreRecoveryBackup(tampered,dest),/schema does not match/);
    assert.equal(existsSync(dest),false);
    const alteredLedger = join(root,'altered.sqlite');
    const wrong = openDatabase(alteredLedger);
    wrong.exec("UPDATE selfhost_migrations SET checksum='wrong'");
    wrong.close();
    await assert.rejects(restoreRecoveryBackup(alteredLedger,dest),/migration ledger/);
    assert.equal(existsSync(dest),false);
    const missing = join(root,'missing.sqlite');
    await assert.rejects(createRecoveryBackup(missing,dest),/existing SQLite/);
    assert.equal(existsSync(missing),false);
    assert.equal(existsSync(dest),false);
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test('CLI snapshot and restore migrate a known older schema only in the recovery copy', () => {
  const root = mkdtempSync(join(tmpdir(), 'bokjion-recovery-older-'));
  const old = join(root, 'old.sqlite');
  const archived = join(root, 'archived.sqlite');
  const recovered = join(root, 'recovered.sqlite');
  try {
    const legacy = new DatabaseSync(old);
    legacy.exec('CREATE TABLE IF NOT EXISTS selfhost_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)');
    const known = migrationFiles();
    // Use the initial office schema and the local auth migration.
    for (const [name, file] of [known[0], known.find(([name]) => name === 'selfhost/001-auth.sql')]) {
      const source = readFileSync(file, 'utf8');
      legacy.exec(source);
      legacy.prepare('INSERT INTO selfhost_migrations VALUES(?,?)').run(name, createHash('sha256').update(source.replace(/\r\n/g,'\n')).digest('hex'));
    }
    legacy.prepare('INSERT INTO organizations VALUES(?,?,?)').run('org','old org','2025-01-01');
    legacy.close();
    const cli = args => execFileSync(process.execPath, ['selfhost/cli.mjs', ...args], {encoding:'utf8',env:{...process.env,WELFARE_DB:old}});
    assert.match(cli(['backup',archived]),/Verified backup/);
    assert.match(cli(['verify-backup',archived]),/older version/);
    assert.match(cli(['restore',archived,recovered]),/sessions revoked/);
    assert.equal(verifyRecoveryFile(old).current,false);
    assert.equal(verifyRecoveryFile(archived).current,false);
    assert.equal(verifyRecoveryFile(recovered).current,true);
    const db = new DatabaseSync(recovered,{readOnly:true});
    assert.equal(db.prepare('SELECT name FROM organizations').get().name,'old org');
    assert.equal(db.prepare('SELECT count(*) AS n FROM document_attachments').get().n,0);
    db.close();
  } finally { rmSync(root,{recursive:true,force:true}); }
});
