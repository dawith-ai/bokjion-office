// Full self-host SQLite recovery. The public web API never exposes local accounts.
import { createHash } from 'node:crypto';
import {
  chmodSync, closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, rmSync, statSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { migrationFiles, openDatabase } from './database.mjs';

const migrateTable = 'CREATE TABLE IF NOT EXISTS selfhost_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)';
const schemaSql = "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name";
const migrationsSql = 'SELECT name,checksum FROM selfhost_migrations ORDER BY name';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function filePath(value) {
  if (!value || value === ':memory:') throw new Error('Select a SQLite database file path.');
  return resolve(value);
}
function exists(path) {
  try { lstatSync(path); return true; } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
function assertNew(path) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    if (exists(path + suffix)) throw new Error('Destination or its SQLite sidecar already exists; choose a new path.');
  }
}
function readOnly(path) {
  if (!exists(path) || !statSync(path).isFile()) throw new Error('Source must be an existing SQLite database file.');
  const sqlite = new DatabaseSync(path, { readOnly: true, timeout: 5000, allowExtension: false });
  try {
    sqlite.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;');
    return sqlite;
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

// Accept an exact known schema version, including its migration ledger. An
// older known prefix (of the office and of the self-host migrations) can be migrated in a separate staged restore file.
function validateDatabase(sqlite) {
  const integrity = sqlite.prepare('PRAGMA integrity_check').all();
  if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
    throw new Error('SQLite integrity check failed.');
  }
  if (sqlite.prepare('PRAGMA foreign_key_check').get()) throw new Error('SQLite foreign-key check failed.');
  const ledger = sqlite.prepare(migrationsSql).all();
  const known = migrationFiles().map(([name, file]) => {
    const source = readFileSync(file, 'utf8');
    return { name, source, checksum: createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex') };
  });
  const applied = new Map(ledger.map(({ name, checksum }) => [name, checksum]));
  const appliedPrefix = kind => {
    const files = known.filter(x => x.name.startsWith(kind));
    const missing = files.findIndex(x => !applied.has(x.name));
    return missing < 0 ? files : files.slice(0, missing);
  };
  const office = appliedPrefix('office/');
  const auth = appliedPrefix('selfhost/');
  const expected = [...office, ...auth];
  if (!office.length || !auth.length || expected.length !== ledger.length || !expected.every(x => applied.get(x.name) === x.checksum)) {
    throw new Error('Unknown, changed, or incomplete migration ledger; use the matching application version.');
  }

  const reference = new DatabaseSync(':memory:');
  try {
    reference.exec(migrateTable);
    for (const { source } of expected) reference.exec(source);
    if (!same(sqlite.prepare(schemaSql).all(), reference.prepare(schemaSql).all())) {
      throw new Error('SQLite schema does not match its migration ledger.');
    }
  } finally {
    reference.close();
  }
  return { migrationCount: ledger.length, current: ledger.length === known.length };
}

export function verifyRecoveryFile(value) {
  const sqlite = readOnly(filePath(value));
  try { return validateDatabase(sqlite); }
  finally { sqlite.close(); }
}

async function cloneToStage(source, stage) {
  const sqlite = readOnly(source);
  try {
    // SQLite's online backup API includes committed WAL data and produces a
    // coherent database snapshot; no copying a live main file by itself.
    await backup(sqlite, stage);
  } finally {
    sqlite.close();
  }
  chmodSync(stage, 0o600);
}

async function saveSnapshot(sourceValue, destinationValue, restore) {
  const source = filePath(sourceValue);
  const destination = filePath(destinationValue);
  if (source === destination) throw new Error('Source and destination must differ.');
  assertNew(destination);
  if (!exists(source) || !statSync(source).isFile()) throw new Error('Source must be an existing SQLite database file.');
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  const stagingDir = mkdtempSync(join(dirname(destination), '.bokjion-recovery-'));
  const stage = join(stagingDir, 'snapshot.sqlite');
  try {
    await cloneToStage(source, stage);
    // A WAL-mode source copies its journal mode to the destination. Convert
    // the staged file to standalone rollback-journal mode before inspection.
    const staged = new DatabaseSync(stage, { timeout: 5000, allowExtension: false });
    try {
      staged.exec('PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE;');
    } finally {
      staged.close();
    }
    let report = verifyRecoveryFile(stage);
    if (restore) {
      // Only the clone is ever migrated. Old browser sessions and sign-up
      // links must not become valid again when restoring an earlier backup.
      // Devices go too: a trial copy must not notify real staff.
      const sqlite = openDatabase(stage);
      try {
        sqlite.exec('PRAGMA journal_mode=DELETE; DELETE FROM selfhost_sessions; DELETE FROM selfhost_signup_tokens; DELETE FROM selfhost_reset_tokens; DELETE FROM selfhost_push_devices;');
      } finally {
        sqlite.close();
      }
      report = verifyRecoveryFile(stage);
    }
    // Publish only a verified, standalone database. Atomic hard linking does
    // not replace an existing path (including one created during the backup).
    if (['-wal', '-shm', '-journal'].some(suffix => exists(stage + suffix))) {
      throw new Error('SQLite snapshot has unexpected sidecars; no file was published.');
    }
    // Windows only flushes a file that was opened for writing.
    const fd = openSync(stage, 'r+');
    try { fsyncSync(fd); } finally { closeSync(fd); }
    assertNew(destination);
    linkSync(stage, destination);
    return { ...report, path: destination, sessionsRevoked: restore };
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

export const createRecoveryBackup = (source, destination) => saveSnapshot(source, destination, false);
export const restoreRecoveryBackup = (source, destination) => saveSnapshot(source, destination, true);
