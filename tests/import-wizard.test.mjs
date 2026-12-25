import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, officeAdapter } from '../selfhost/database.mjs';
import { migrationAction } from '../lib/import-migration.mjs';

const sql = openDatabase(':memory:'), base = officeAdapter(sql);
let beforeBatch = null;
const db = { prepare: base.prepare, batch(x) { const fn = beforeBatch; beforeBatch = null; fn?.(); return base.batch(x); } };
const q = (s, ...a) => db.prepare(s).bind(...a), all = async (s, ...a) => (await q(s, ...a).all()).results;
const fail = (status, m) => { throw Object.assign(new Error(m), { status }); };
const required = (x, n, label) => { if (typeof x !== 'string' || !x.trim() || x.trim().length > n) fail(400, label + '을(를) 확인해 주세요.'); return x.trim(); };
const result = (d, s = 200) => Response.json(d, { status: s });
const time = new Date().toISOString();
for (const org of ['org', 'other']) sql.prepare('INSERT INTO organizations VALUES(?,?,?)').run(org, org, time);
const member = (org, id, name, role = 'staff') => sql.prepare('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)').run(org, id, id + '@Example.test', name, role);
member('org', 'owner', '관리자', 'admin'); member('org', 'kim', '김복지'); member('org', 'lee1', '이동명'); member('org', 'lee2', '이동명');
member('org', 'gone', '퇴직자', 'retired'); member('other', 'boss', '타기관', 'admin'); member('other', 'out', '외부인');
const project = (id, org, year, code) => sql.prepare('INSERT INTO projects(id,org_id,year,code,name,owner_id) VALUES(?,?,?,?,?,?)').run(id, org, year, code, code, 'kim');
project('p1', 'org', 2026, 'S01'); project('p2', 'org', 2026, 'S02'); project('p3', 'org', 2025, 'OLD'); project('p4', 'other', 2026, 'X01');

async function call(type, action, rows, { status = 200, role = 'admin', year = 2026, ...more } = {}) {
  const ctx = { q, all, db, org: 'org', m: { role }, user: { id: 'owner' }, now: () => time, uuid: () => crypto.randomUUID(), fail, required, result };
  try {
    const res = await migrationAction({ action: 'migration_' + action, type, year, rows, ...more }, ctx);
    assert.equal(status, 200, 'expected ' + status);
    return await res.json();
  } catch (e) { if (!e.status) throw e; assert.equal(e.status, status, e.message); return e.message; }
}
const count = (table, org = 'org') => sql.prepare(`SELECT count(*) n FROM ${table} WHERE org_id=?`).get(org).n;
const audits = action => sql.prepare('SELECT detail FROM audit WHERE org_id=? AND action=?').all('org', action).map(x => x.detail);
const budget = (code, account = '급식비', fund = '보조금', amount = 1000) => ({ code, account, fund, amount });
const demote = () => sql.prepare("UPDATE members SET role='manager' WHERE org_id='org' AND user_id='owner'").run();
const promote = () => sql.prepare("UPDATE members SET role='admin' WHERE org_id='org' AND user_id='owner'").run();

test('admin only except budgets, 300 row boundary and offset row numbers', async () => {
  for (const type of ['projects', 'budgets', 'metrics', 'leave', 'staff']) for (const role of ['finance', 'manager', 'staff']) {
    if (type !== 'budgets' || role !== 'finance') await call(type, 'commit', [], { status: 403, role });
  }
  const rows = Array.from({ length: 300 }, (_, i) => ({ code: 'N' + i, name: '사업', owner: 'kim' }));
  assert.equal((await call('projects', 'preview', rows)).count, 300);
  assert.match(await call('projects', 'preview', [...rows, rows[0]], { status: 400 }), /1~300행/);
  assert.match(await call('staff', 'preview', Array(301).fill({}), { status: 400 }), /1~300행/);
  assert.deepEqual((await call('budgets', 'preview', [budget('S01'), budget('없음')], { offset: 600 })).errors.map(e => e.row), [603]);
  assert.deepEqual((await call('staff', 'preview', [{ email: 'x' }], { offset: 300 })).errors.map(e => e.row), [302]);
  for (const offset of [-1, 1.5, 100001, null]) await call('budgets', 'preview', [budget('S01')], { status: 400, offset });
});
test('owner resolves by id, then e-mail, then a unique name', async () => {
  const p = (code, owner) => ({ code, name: '사업', owner });
  const ok = await call('projects', 'preview', [p('A', 'kim'), p('B', 'KIM@example.TEST'), p('C', ' 김복지 '), { code: 'D', name: '사업', ownerId: 'lee2' }]);
  assert.deepEqual(ok.rows.map(r => r.ownerId), ['kim', 'kim', 'kim', 'lee2']);
  const bad = await call('projects', 'preview', [p('A', '이동명'), p('B', '퇴직자'), p('C', 'gone'), p('D', 'out@example.test'), p('E', '외부인')]);
  assert.equal(bad.errors.length, 5);
  assert.equal(bad.errors[0].message, '같은 이름의 직원이 여러 명입니다. 이메일로 입력해 주세요.');
  beforeBatch = () => sql.prepare("UPDATE members SET role='retired' WHERE user_id='lee2'").run();
  await call('projects', 'commit', [p('A', 'kim'), p('B', 'lee2')], { status: 409 });
  sql.prepare("UPDATE members SET role='staff' WHERE user_id='lee2'").run();
  assert.equal(count('projects'), 3);
});
test('budgets: validation, tenant scope, duplicates and all-or-nothing writes', async () => {
  const bad = await call('budgets', 'preview', [budget('S01'), budget('S01'), budget('OLD'), budget('X01'), budget('S02', ''), budget('S02', '운영비', '자부담', -1), budget('S02', '운영비', '자부담', 1.5), budget('S02', '운영비', '자부담', 1e12 + 1)]);
  assert.deepEqual(bad.errors.map(e => e.row), [3, 4, 5, 6, 7, 8, 9]);
  assert.match(bad.errors[1].message, /사업을 찾을 수 없습니다/);
  await call('budgets', 'commit', [budget('S01'), budget('X01')], { status: 400 });
  assert.equal(count('budget_lines'), 0);
  const rows = (await call('budgets', 'preview', [budget('S01', '급식비', '보조금', '1200'), budget('S02', '급식비', '보조금', 1e12)])).rows;
  assert.equal(count('budget_lines'), 0);
  assert.deepEqual(await call('budgets', 'commit', rows), { ok: true, count: 2 });
  assert.deepEqual({ ...sql.prepare("SELECT project_id,original,current,version FROM budget_lines WHERE project_id='p1'").get() }, { project_id: 'p1', original: 1200, current: 1200, version: 1 });
  assert.deepEqual(audits('예산 일괄 이관'), ['2026년 · 2건']);
  await call('budgets', 'commit', [budget('S01', '운영비'), budget('S01')], { status: 409 });
  beforeBatch = () => sql.prepare("INSERT INTO budget_lines(id,org_id,project_id,account,fund,original,current,version) VALUES('race','org','p1','경합','보조금',1,1,1)").run();
  await call('budgets', 'commit', [budget('S01', '운영비'), budget('S01', '경합')], { status: 409 });
  assert.equal(count('budget_lines'), 3);
  beforeBatch = () => sql.prepare("UPDATE projects SET code='S02-1' WHERE id='p2'").run();
  await call('budgets', 'commit', [budget('S01', '운영비'), budget('S02', '운영비')], { status: 409 });
  beforeBatch = demote;
  await call('budgets', 'commit', [budget('S01', '운영비')], { status: 409 });
  promote();
  assert.equal(count('budget_lines'), 3); assert.equal(count('budget_lines', 'other'), 0);
  assert.equal(audits('예산 일괄 이관').length, 1);
});
test('leave: half-day units, member resolution, duplicates and all-or-nothing writes', async () => {
  const l = (member, days = 15) => ({ member, days });
  const bad = await call('leave', 'preview', [l('김복지'), l('kim@example.test'), l('이동명'), l('외부인'), l('퇴직자'), l('lee1', 15.3), l('lee1', 366.5), l('lee1', -1), l('lee1', ''), l('lee1', '0x10')]);
  assert.deepEqual(bad.errors.map(e => e.row), [3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const ok = await call('leave', 'preview', [l('김복지', 15.5), l('lee1@example.test', '0')]);
  assert.deepEqual(ok.rows, [{ member: 'kim', days: 15.5 }, { member: 'lee1', days: 0 }]);
  assert.equal(count('leave_allocations'), 0);
  await call('leave', 'commit', ok.rows);
  assert.deepEqual({ ...sql.prepare("SELECT year,minutes,version FROM leave_allocations WHERE user_id='kim'").get() }, { year: 2026, minutes: 7440, version: 1 });
  assert.deepEqual(audits('연차 일괄 이관'), ['2026년 · 2건']);
  assert.match(await call('leave', 'commit', [l('lee2'), l('kim')], { status: 409 }), /이미 연차가 부여된 직원/);
  beforeBatch = () => sql.prepare("INSERT INTO leave_allocations(org_id,user_id,year,minutes,version) VALUES('org','lee2',2026,480,1)").run();
  await call('leave', 'commit', [l('owner'), l('lee2')], { status: 409 });
  beforeBatch = () => sql.prepare("UPDATE members SET role='retired' WHERE user_id='lee1'").run();
  await call('leave', 'commit', [l('kim'), l('lee1')], { status: 409, year: 2027 });
  beforeBatch = demote;
  await call('leave', 'commit', [l('owner')], { status: 409 });
  promote();
  assert.equal(count('leave_allocations'), 3);
  assert.equal(audits('연차 일괄 이관').length, 1);
});

test('finance staff import budget lines, and losing the role mid-request blocks the write', async () => {
  const setRole = role => sql.prepare("UPDATE members SET role=? WHERE org_id='org' AND user_id='owner'").run(role);
  const before = count('budget_lines');
  setRole('finance');
  beforeBatch = () => setRole('staff');
  await call('budgets', 'commit', [budget('S01', '회계 담당 등록')], { status: 409, role: 'finance' });
  assert.equal(count('budget_lines'), before);
  setRole('finance');
  assert.equal((await call('budgets', 'commit', [budget('S01', '회계 담당 등록')], { role: 'finance' })).count, 1);
  assert.equal(count('budget_lines'), before + 1);
  promote();
});
test('a sheet may name the project instead of its code, and spaced-out names still match', async () => {
  sql.prepare("UPDATE projects SET name='경로 식당' WHERE id='p1'").run();
  const ok = await call('budgets', 'preview', [budget('경로식당', '새 과목')]);
  assert.deepEqual([ok.errors, ok.rows[0].code], [[], 'S01']);
  sql.prepare("UPDATE projects SET name='경로식당' WHERE id='p2'").run();
  assert.match((await call('budgets', 'preview', [budget('경로식당', '새 과목')])).errors[0].message, /여러 개/);
  assert.equal((await call('projects', 'preview', [{ code: 'Z', name: '사업', owner: '김 복 지' }])).rows[0].ownerId, 'kim');
});
