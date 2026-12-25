// 체험판이 실제 업무 규칙과 전체 마이그레이션 위에서 만들어지는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { create } from '../public/demo/backend.mjs';
import { people } from '../public/demo/seed.mjs';

const root = new URL('../', import.meta.url);
export async function openDemo() {
  const module = { exports: {} }; // 저장소가 ESM이라 UMD 파일은 require로 바로 읽을 수 없다
  new Function('module', 'exports', 'require', '__filename', '__dirname', await readFile(new URL('public/demo/vendor/sql-wasm.js', root), 'utf8'))(module, module.exports, createRequire(import.meta.url), '', '');
  const SQL = await module.exports({ wasmBinary: await readFile(new URL('public/demo/vendor/sql-wasm.wasm', root)) });
  const files = (await readdir(new URL('drizzle/', root))).filter(f => /^\d{4}_.+\.sql$/.test(f)).sort();
  return create(SQL, await Promise.all(files.map(f => readFile(new URL('drizzle/' + f, root), 'utf8'))));
}

test('the demo opens at the turn of the year', async t => {
  for (const now of ['2026-12-25T03:00:00Z', '2026-12-31T14:30:00Z', '2026-12-31T15:30:00Z']) {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
    await openDemo();
    t.mock.timers.reset();
  }
});

test('demo institution is seeded through the real rules and each role sees its own work', async () => {
  const { call } = await openDemo(), origin = 'http://demo.local';
  const [lead, staff, finance, admin] = people;
  const org = (await (await call(admin, origin + '/api/office')).json()).organizations[0].id;
  const view = async p => (await call(p, origin + '/api/office?org=' + org)).json();
  assert.equal((await view(lead)).documentCounts.pending >= 3, true);
  assert.equal((await view(staff)).documentCounts.pending, 0);
  assert.equal((await view(staff)).audit.length, 0);
  const f = await view(finance);
  assert.equal(f.modules.projects.length, 3);
  assert.ok(f.modules.budgets.every(b => b.current - b.reserved - b.spent >= 0));
  assert.ok(f.modules.expenses.some(e => e.status === 'approved' && !e.paid_at), 'finance has a resolution to write');
  assert.equal((await call({ id: 'x', name: 'x', email: 'x@example.org' }, origin + '/api/office?org=' + org)).status, 403);
});
