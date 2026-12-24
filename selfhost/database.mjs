import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const migrationsRoot = new URL('../drizzle/', import.meta.url);
const selfhostRoot = new URL('./', import.meta.url);

export function databasePath(env = process.env) {
  return env.WELFARE_DB
    ? resolve(env.WELFARE_DB)
    : fileURLToPath(new URL('../data/welfare.sqlite', import.meta.url));
}

export function transaction(sqlite, callback, begin = 'BEGIN IMMEDIATE') {
  sqlite.exec(begin);
  try {
    const result = callback();
    sqlite.exec('COMMIT');
    return result;
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

export function migrationFiles() {
  const list = (prefix, root, pattern) => readdirSync(root)
    .filter(name => pattern.test(name))
    .sort()
    .map(name => [prefix + name, new URL(name, root)]);
  return [
    ...list('office/', migrationsRoot, /^\d{4}_.+\.sql$/),
    ...list('selfhost/', selfhostRoot, /^\d{3}-.+\.sql$/),
  ];
}

function migrate(sqlite) {
  const files = migrationFiles();
  transaction(sqlite, () => {
    sqlite.exec('CREATE TABLE IF NOT EXISTS selfhost_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)');
    const read = sqlite.prepare('SELECT checksum FROM selfhost_migrations WHERE name=?');
    const record = sqlite.prepare('INSERT INTO selfhost_migrations VALUES (?,?)');
    for (const [name, path] of files) {
      const source = readFileSync(path, 'utf8');
      const checksum = createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex');
      const alreadyApplied = read.get(name);
      if (alreadyApplied?.checksum !== undefined && alreadyApplied.checksum !== checksum) {
        throw new Error('Previously applied migration changed: ' + name);
      }
      if (!alreadyApplied) {
        sqlite.exec(source);
        record.run(name, checksum);
      }
    }
  });
}

export function openDatabase(path = databasePath()) {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    closeSync(openSync(path, 'a', 0o600));
  }
  const sqlite = new DatabaseSync(path, { timeout: 5000 });
  try {
    migrate(sqlite);
    return sqlite;
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

export function officeAdapter(sqlite) {
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...params) {
          return {
            first() {
              return statement.get(...params) ?? null;
            },
            all() {
              return { results: statement.all(...params) };
            },
            run() {
              if (statement.columns().length) {
                return { results: statement.all(...params), meta: { changes: 0 } };
              }
              return { results: [], meta: { changes: statement.run(...params).changes } };
            },
          };
        },
      };
    },
    batch(statements) {
      return transaction(sqlite, () => statements.map(statement => statement.run()));
    },
  };
}
