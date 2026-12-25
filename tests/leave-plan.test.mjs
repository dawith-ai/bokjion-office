import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayMinutes, leaveDays } from '../lib/leave-plan.mjs';
import { processOffice } from '../lib/office.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

test('the first year earns one day per completed month, up to today', () => {
  const at = today => leaveDays('2026-03-10', 2026, today);
  assert.deepEqual(['2026-03-10', '2026-04-09', '2026-04-10', '2026-12-31'].map(at), [0, 0, 1, 9]);
  assert.equal(leaveDays('2026-01-01', 2026, '2026-12-31'), 11);
  assert.equal(leaveDays('2026-01-31', 2026, '2026-02-28'), 0);
  assert.equal(leaveDays('2026-01-31', 2026, '2026-03-01'), 1);
  assert.equal(leaveDays('2027-02-01', 2026, '2026-12-31'), 0);
});
test('the second year is prorated and keeps the monthly days until the anniversary', () => {
  assert.equal(leaveDays('2025-07-01', 2026, '2026-01-01'), 8 + 1);
  assert.equal(leaveDays('2025-07-01', 2026, '2026-12-31'), 8 + 6);
  assert.equal(leaveDays('2025-07-01', 2026, '2025-12-25'), 8 + 1);
});
test('later years add a day every two years and stop at 25', () => {
  const years = hire => [2, 3, 4, 5, 6, 20, 21, 22, 40].map(n => leaveDays(hire, 2000 + n, '2050-01-01'));
  assert.deepEqual(years('2000-07-01'), [15, 15, 16, 16, 17, 24, 24, 25, 25]);
  assert.deepEqual([1, 2, 3, 5, 21].map(n => leaveDays('2000-01-01', 2000 + n, '2050-01-01')), [15, 15, 16, 17, 25]);
});
test('a fiscal-year grant never falls behind the hire-date rule for finished years', () => {
  for (let m = 1; m <= 12; m++) for (let k = 1; k < 30; k++) {
    const hire = `2000-${String(m).padStart(2, '0')}-15`, byHire = Math.min(25, 15 + Math.floor((k - 1) / 2));
    // 입사일 기준으로 k년을 채운 해의 다음 1월 1일까지는 같은 일수에 이른다.
    assert.ok(leaveDays(hire, 2000 + k + 1, '2060-01-01') >= byHire, hire + ' ' + k);
  }
});
test('a day is at most eight hours', () => {
  assert.equal(dayMinutes({ start: '09:00', end: '18:00', breakMinutes: 60 }), 480);
  assert.equal(dayMinutes({ start: '10:00', end: '16:00', breakMinutes: 60 }), 300);
  assert.equal(dayMinutes({ start: '08:00', end: '20:00', breakMinutes: 60 }), 480);
});

test('hire dates and grants are admin-only, version-checked and never cut used leave', async t => {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...a) => sqlite.prepare(sql).run(...a), get = (sql, ...a) => sqlite.prepare(sql).get(...a);
  run("INSERT INTO organizations(id,name,created_at) VALUES('org','org','2026')");
  for (const [id, role] of [['admin', 'admin'], ['worker', 'staff'], ['mate', 'staff'], ['gone', 'retired']]) run("INSERT INTO members(org_id,user_id,email,name,role) VALUES('org',?,?,?,?)", id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite), request = (actor, init) => processOffice(new Request('https://t.local/api/office?org=org', init), db, { id: actor, email: actor + '@example.org', name: actor });
  const service = async (actor, b, expected = 200) => {
    const r = await request(actor, { method: 'POST', headers: { origin: 'https://t.local', 'content-type': 'application/json' }, body: JSON.stringify(b) }), body = await r.json();
    assert.equal(r.status, expected, JSON.stringify(body)); return body;
  };
  const read = async actor => (await (await request(actor, {})).json()).modules;
  const year = new Date(Date.now() + 32400000).getUTCFullYear(), hireDate = year - 3 + '-01-02';
  const hire = (rows, status, actor = 'admin') => service(actor, { action: 'hr_hire_save', rows }, status);
  const grant = (rows, extra = {}, status = 200, actor = 'admin') => service(actor, { action: 'hr_leave_grant', year, rows, ...extra }, status);
  await hire([{ userId: 'worker', hireDate }], 403, 'worker');
  await hire([{ userId: 'worker', hireDate: '2026-02-30' }], 400);
  await hire([], 400);
  assert.equal((await hire([{ userId: 'worker', hireDate }, { userId: 'gone', hireDate }, { userId: 'nobody', hireDate }])).saved, 1);
  assert.equal((await read('worker')).leavePlan, undefined);
  assert.equal((await read('admin')).leavePlan.rows.find(r => r.year === year).days, 15);
  await grant([{ userId: 'worker', version: 0 }], {}, 403, 'worker');
  await grant([{ userId: 'worker', version: 0 }], { year: year + 2 }, 400);
  const first = await grant([{ userId: 'worker', version: 0 }, { userId: 'mate', version: 0 }]);
  assert.deepEqual([first.granted, first.skipped], [1, ['mate']]);
  assert.equal(get("SELECT minutes FROM leave_allocations WHERE user_id='worker'").minutes, 7200);
  assert.deepEqual((await grant([{ userId: 'worker', version: 0 }])).skipped, ['worker']);
  // 쓴 연차가 계산값보다 많으면 줄이지 않는다.
  run("UPDATE leave_allocations SET minutes=9000 WHERE user_id='worker'");
  run("INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at) VALUES('d','org','worker','t','휴가 신청','b','approved','[\"admin\"]',1,2,?,?)", year + '-01-05T00:00:00.000Z', year + '-01-05T00:00:00.000Z');
  run("INSERT INTO hr_requests VALUES('h','org','worker','d','leave',?,?,?,0,8000,NULL)", year + '-02-02', year + '-02-02T09:00', year + '-02-02T18:00');
  assert.deepEqual((await grant([{ userId: 'worker', version: 1 }])).skipped, ['worker']);
  assert.equal(get("SELECT minutes FROM leave_allocations WHERE user_id='worker'").minutes, 9000);
  assert.equal((await hire([{ userId: 'worker', hireDate: '' }])).saved, 1);
  assert.equal((await read('admin')).leavePlan.hires.length, 0);
});
