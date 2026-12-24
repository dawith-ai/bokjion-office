import { processOffice } from '../../lib/office.mjs';
import { people, seed } from './seed.mjs';

const store = 'bokjion-demo-v18', who = store + '-person';

// 체험 자료는 IndexedDB 한 칸에 통째로 둔다. 저장이 막힌 브라우저에서도 체험은 된다.
const idb = (mode, run) => new Promise(resolve => {
  let open;
  try { open = indexedDB.open(store, 1); } catch { return resolve(null); }
  open.onupgradeneeded = () => open.result.createObjectStore('db');
  open.onerror = () => resolve(null);
  open.onsuccess = () => {
    const tx = open.result.transaction('db', mode), request = run(tx.objectStore('db'));
    tx.oncomplete = () => { open.result.close(); resolve(request.result ?? null); };
    tx.onerror = tx.onabort = () => { open.result.close(); resolve(null); };
  };
});

export function adapter(sqlite) {
  const rows = (sql, params) => {
    const statement = sqlite.prepare(sql), out = [];
    try { statement.bind(params); while (statement.step()) out.push(statement.getAsObject()); } finally { statement.free(); }
    return out;
  };
  return {
    prepare: sql => ({ bind: (...params) => ({
      first: () => rows(sql, params)[0] ?? null,
      all: () => ({ results: rows(sql, params) }),
      run: () => {
        const results = rows(sql, params);
        return { results, meta: { changes: /^\s*(insert|update|delete|replace)/i.test(sql) ? sqlite.getRowsModified() : 0 } };
      },
    }) }),
    batch(statements) {
      sqlite.run('BEGIN IMMEDIATE');
      try { const out = statements.map(s => s.run()); sqlite.run('COMMIT'); return out; }
      catch (error) { sqlite.run('ROLLBACK'); throw error; }
    },
  };
}

// 브라우저의 Request는 Origin 헤더를 직접 넣을 수 없어 같은 모양의 객체를 넘긴다.
export function request(url, options = {}) {
  const body = options.body ?? null, wrapped = new Response(body);
  return { url: String(url), method: options.method || 'GET', body: wrapped.body,
    headers: new Headers({ ...options.headers, origin: new URL(url).origin }),
    text: () => wrapped.text(), arrayBuffer: () => wrapped.arrayBuffer() };
}

export async function create(SQL, migrations, bytes) {
  const sqlite = bytes ? new SQL.Database(bytes) : new SQL.Database();
  if (!bytes) for (const sql of migrations) sqlite.exec(sql);
  sqlite.run('PRAGMA foreign_keys=ON');
  const db = adapter(sqlite);
  const call = (person, url, options) => processOffice(request(url, options), db, { id: person.id, name: person.name, email: person.email });
  if (!bytes) await seed({ db, call, origin: globalThis.location?.origin || 'http://demo.local' });
  return { sqlite, db, call };
}

export async function start() {
  await new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/demo/vendor/sql-wasm.js'; s.onload = resolve; s.onerror = reject; document.head.append(s);
  });
  const SQL = await initSqlJs({ locateFile: f => '/demo/vendor/' + f });
  const names = await (await fetch('/drizzle/files.json')).json();
  const migrations = await Promise.all(names.map(async n => (await fetch('/drizzle/' + n)).text()));
  const version = names.at(-1);
  const saved = await idb('readonly', s => s.get('current'));
  const office = await create(SQL, migrations, saved?.version === version ? saved.bytes : null);
  let id = localStorage.getItem(who);
  if (!people.some(p => p.id === id)) id = people[0].id;

  // export()는 연결을 다시 열므로 foreign_keys를 매번 되살린다.
  const save = () => {
    const bytes = office.sqlite.export(); office.sqlite.run('PRAGMA foreign_keys=ON');
    return idb('readwrite', s => s.put({ version, bytes }, 'current'));
  };
  if (!saved) await save();
  let queue = Promise.resolve();
  return {
    people, current: () => id,
    become(next) { localStorage.setItem(who, next); },
    async reset() { localStorage.removeItem(who); await idb('readwrite', s => s.delete('current')); },
    // sql.js는 연결이 하나라 요청을 순서대로 처리한다.
    handle(url, options) {
      const run = queue.then(async () => {
        const response = await office.call(people.find(p => p.id === id), url, options);
        if (options?.method === 'POST') await save();
        return response;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}
