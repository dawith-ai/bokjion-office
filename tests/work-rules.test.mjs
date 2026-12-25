import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leaveDaysByHire } from '../lib/leave-plan.mjs';
import { processOffice } from '../lib/office.mjs';
import { defaultSettings, normalizeSettings } from '../lib/org-settings.mjs';
import { addDays, leaveDayMinutes, leaveYearOf, planFor, workMinutes } from '../lib/work-rules.mjs';
import { weekLoad, weekStart } from '../lib/work-week.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const fail = (status, message) => { throw Object.assign(Error(message), { status }); };
const make = over => normalizeSettings({ ...defaultSettings(), ...over }, fail);
const day = { id: 'day', name: '주간', start: '09:00', end: '18:00', breakMinutes: 60 };
const night = { id: 'night', name: '야간', start: '18:00', end: '09:00', breakMinutes: 420 };
const part = { userId: 'worker', days: [5, 1, 3], start: '10:00', end: '15:00', breakMinutes: 0 };
const today = new Date(Date.now() + 32400000).toISOString().slice(0, 10);

test('work rules reject what the screens could not have sent', () => {
  const bad = over => assert.throws(() => make(over), { status: 400 }, JSON.stringify(over));
  bad({ shifts: [day, { ...night, id: 'day' }] });
  bad({ shifts: [day, { ...night, name: ' 주간 ' }] });
  bad({ shifts: [{ ...day, breakMinutes: 535 }] });
  bad({ shifts: [{ ...day, extra: 1 }] });
  bad({ shifts: Array.from({ length: 9 }, (_, i) => ({ ...day, id: 's' + i, name: '조' + i })) });
  bad({ memberHours: [{ ...part, days: [] }] });
  bad({ memberHours: [{ ...part, days: [1, 1] }] });
  bad({ memberHours: [{ ...part, end: '09:00' }] });
  bad({ memberHours: [part, part] });
  bad({ holidays: [{ date: '2027-02-30', name: '휴무' }] });
  bad({ holidays: [{ date: '2027-01-01', name: '가' }, { date: '2027-01-01', name: '나' }] });
  for (const workLimit of [{ on: true, hours: 53, warnHours: 4 }, { on: true, hours: 10, warnHours: 10 }, { on: 1, hours: 40, warnHours: 4 }]) bad({ workLimit });
  for (const leaveRule of [{ basis: 'hire', extraDays: '1' }, { basis: 'hire', extraDays: .3 }, { basis: 'other', extraDays: 0 }, { basis: 'fiscal', extraDays: -1 }]) bad({ leaveRule });
  assert.deepEqual(make({ memberHours: [part] }).memberHours[0].days, [1, 3, 5]);
  assert.equal(workMinutes(night), 480);
  assert.equal(workMinutes({ start: '09:00', end: '09:00', breakMinutes: 480 }), 960);
});

test('the plan for a day follows holidays, personal hours and the roster', () => {
  const s = make({ shifts: [day, night], shiftWorkers: ['nurse'], memberHours: [part], holidays: [{ date: '2027-01-01', name: '새해' }] });
  const office = planFor(s, 'other'), own = planFor(s, 'worker'), shift = planFor(s, 'nurse', new Map([['2027-01-01', 'night'], ['2027-01-02', 'gone']]));
  assert.equal(office('2027-01-01'), null); assert.equal(office('2027-01-04').start, '09:00'); assert.equal(office('2027-01-02'), null);
  assert.equal(own('2027-01-04').end, '15:00'); assert.equal(own('2027-01-05'), null);
  assert.equal(shift('2027-01-01').name, '야간'); assert.equal(shift('2027-01-02'), null);
  const load = (id, planOf) => weekLoad({ start: '2027-01-04', now: Date.parse('2027-01-03T00:00:00Z'), workHours: s.workHours, attendance: [], requests: [], shift: id === 'nurse', planOf }).expected;
  assert.equal(load('other', office), 2400);
  assert.equal(load('worker', own), 900);
  // 어젯밤 시작한 근무는 자정이 지나도 끝날 때까지 예상에 남는다.
  const lastNight = now => weekLoad({ start: '2027-01-04', now: Date.parse(now), workHours: s.workHours, attendance: [], requests: [], shift: true, planOf: planFor(s, 'nurse', new Map([['2027-01-04', 'night']])) }).expected;
  assert.deepEqual([lastNight('2027-01-04T18:00:00Z'), lastNight('2027-01-05T00:00:00Z')], [480, 0]);
  assert.equal(load('nurse', planFor(s, 'nurse', new Map([['2027-01-04', 'night'], ['2027-01-06', 'night'], ['2027-01-08', 'day']]))), 1440);
});

test('hire-date leave years start on the hire day and part-time days shrink with the hours', () => {
  assert.deepEqual(['2027-03-09', '2027-03-10'].map(d => leaveYearOf(d, '2025-03-10', 'hire')), [2026, 2027]);
  assert.equal(leaveYearOf('2027-03-09', '2025-03-10', 'fiscal'), 2027);
  assert.equal(leaveYearOf('2027-03-09', undefined, 'hire'), 2027);
  assert.deepEqual([2024, 2025, 2026, 2027, 2028, 2046].map(y => leaveDaysByHire('2025-03-10', y, '2026-03-09')), [0, 11, 15, 15, 16, 25]);
  assert.equal(leaveDaysByHire('2025-03-10', 2025, '2025-05-09'), 1);
  assert.equal(leaveDaysByHire('2025-03-10', 2026, '2026-03-10', 2.5), 17.5);
  assert.deepEqual(leaveDayMinutes(make({ memberHours: [part] }), 'worker'), { perDay: 180, partTime: true });
  assert.equal(leaveDayMinutes(make({ memberHours: [{ ...part, days: [1, 3] }] }), 'worker').perDay, 0);
  assert.equal(leaveDayMinutes(make({}), 'worker').perDay, 480);
  // 하루 7시간 기관의 주 20시간 직원: 15일 × 20/35 × 8시간.
  const seven = { start: '09:00', end: '17:00', breakMinutes: 60 }, half = { ...part, days: [1, 2, 3, 4, 5], start: '09:00', end: '13:00' };
  assert.ok(Math.abs(leaveDayMinutes(make({ workHours: seven, memberHours: [half] }), 'worker').perDay * 15 / 60 - 68.57) < .01);
  assert.deepEqual(leaveDayMinutes(make({ memberHours: [{ ...half, start: '10:00', end: '19:00', breakMinutes: 60 }] }), 'worker'), { perDay: 480, partTime: false });
});

function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...a) => sqlite.prepare(sql).run(...a), get = (sql, ...a) => sqlite.prepare(sql).get(...a);
  for (const org of ['org', 'other']) run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', org, org, '2026');
  for (const [org, id, role] of [['org', 'admin', 'admin'], ['org', 'worker', 'staff'], ['org', 'nurse', 'staff'], ['org', 'gone', 'retired'], ['other', 'far', 'admin']]) run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', org, id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite), request = (actor, init, org = 'org') => processOffice(new Request('https://t.local/api/office?org=' + org, init), db, { id: actor, email: actor + '@example.org', name: actor });
  const post = async (actor, b, expected = 200, org) => {
    const r = await request(actor, { method: 'POST', headers: { origin: 'https://t.local', 'content-type': 'application/json' }, body: JSON.stringify(b) }, org), body = await r.json();
    assert.equal(r.status, expected, JSON.stringify(body)); return body;
  };
  const read = async actor => (await request(actor, {})).json();
  const save = async (section, value, expected = 200, actor = 'admin') => post(actor, { action: 'org_settings_save', section, value, version: (await read('admin')).orgSettings.version }, expected);
  return { run, get, post, read, save };
}

test('the roster is read by everyone, changed by admins and never overwrites a newer cell', async t => {
  const { get, post, read, save } = office(t), from = weekStart(today), to = addDays(from, 6);
  await save('shifts', [day, night], 403, 'worker');
  await save('shifts', [day, night]); await save('shiftWorkers', ['nurse']);
  const cell = (shiftId, before, over = {}) => ({ userId: 'nurse', date: from, shiftId, before, ...over });
  const put = (cells, status, actor = 'admin') => post(actor, { action: 'roster_save', cells }, status);
  const rows = async (actor = 'worker') => (await post(actor, { action: 'roster_read', from, to })).rows;
  await put([cell('day', '')], 403, 'nurse');
  for (const wrong of [cell('none', ''), cell('day', '', { userId: 'worker' }), cell('day', '', { userId: 'gone' }), cell('day', '', { date: '2027-02-30' })]) await put([wrong], 400);
  await put([cell('day', ''), cell('night', '')], 400); await put([], 400);
  assert.deepEqual(await put([cell('day', '')]), { ok: true, saved: 1, skipped: 0 });
  assert.deepEqual(await put([cell('night', '')]), { ok: true, saved: 0, skipped: 1 });
  assert.equal((await rows())[0].shift_id, 'day');
  assert.equal((await put([cell('', 'night')])).skipped, 1);
  assert.equal((await put([cell('', 'day')])).saved, 1);
  assert.deepEqual(await rows(), []);

  const fill = (over, status, actor = 'admin') => post(actor, { action: 'roster_fill', userId: 'nurse', from, to, order: ['night', '', 'day'], ...over }, status);
  await fill({}, 403, 'nurse'); await fill({ order: ['', ''] }, 400); await fill({ order: [] }, 400); await fill({ to: addDays(from, 92) }, 400); await fill({ to: addDays(from, -1) }, 400);
  await fill({});
  assert.deepEqual((await rows('nurse')).map(x => [x.work_date, x.shift_id]), [[0, 'night'], [2, 'day'], [3, 'night'], [5, 'day'], [6, 'night']].map(([n, s]) => [addDays(from, n), s]));
  await post('admin', { action: 'roster_read', from, to: addDays(from, 42) }, 400);
  assert.deepEqual((await post('far', { action: 'roster_read', from, to }, 200, 'other')).rows, []);
  const week = (await read('admin')).modules.hrAdvanced.week;
  assert.equal(week.rows.find(r => r.user_id === 'nurse').rostered, true);
  assert.ok(week.rows.find(r => r.user_id === 'nurse').expected <= 2400);
  await save('shifts', [day], 400);
  assert.equal(get("SELECT count(*) n FROM audit WHERE action='근무표 저장'").n, 5);
});

test('personal hours stay private and leave follows the hire date when chosen', async t => {
  const { run, get, post, read, save } = office(t), year = Number(today.slice(0, 4));
  await save('memberHours', [{ ...part }, { ...part, userId: 'nurse', days: [1, 2, 3, 4, 5] }]);
  assert.deepEqual((await read('worker')).orgSettings.settings.memberHours.map(x => x.userId), ['worker']);
  await save('memberHours', []);
  await save('leaveRule', { basis: 'hire', extraDays: 1 });
  // 내일이 입사 기념일이면 지금은 지난해에 시작한 해다.
  const md = addDays(today, 1).slice(5) === '02-29' ? '03-01' : addDays(today, 1).slice(5), turn = addDays(today, 1).slice(0, 4) !== String(year), hireDate = year - 3 + '-' + md;
  const now = turn ? year : year - 1;
  await post('admin', { action: 'hr_hire_save', rows: [{ userId: 'worker', hireDate }] });
  const plan = (await read('admin')).modules.leavePlan;
  assert.equal(plan.basis, 'hire');
  assert.equal(plan.rows.find(r => r.current).year, now);
  const grant = (y, status) => post('admin', { action: 'hr_leave_grant', year, rows: [{ userId: 'worker', year: y, version: 0 }] }, status);
  await grant(now + 2, 400); await grant(now - 1, 400);
  assert.equal((await grant(now)).granted, 1);
  const given = get("SELECT year,minutes FROM leave_allocations WHERE user_id='worker'");
  assert.deepEqual({ ...given }, { year: now, minutes: (15 + Math.floor((now - (year - 3) - 1) / 2) + 1) * 480 });
  const move = (status, extra = {}) => post('admin', { action: 'hr_hire_save', rows: [{ userId: 'worker', hireDate: year - 4 + '-' + md }], ...extra }, status);
  await move(409); await move(200, { confirmed: true });
  // 반려된 휴가만 있으면 옮겨 갈 연차가 없으므로 묻지 않는다.
  run("INSERT INTO documents(id,org_id,author_id,kind,title,body,approvers,status,created_at,updated_at) VALUES('r','org','nurse','휴가','휴가','','[]','rejected','2026','2026')");
  run("INSERT INTO hr_requests(id,org_id,user_id,doc_id,type,start,end,work_date,break_minutes,minutes) VALUES('hr','org','nurse','r','leave',?,?,?,60,480)", today + 'T09:00', today + 'T18:00', today);
  await post('admin', { action: 'hr_hire_save', rows: [{ userId: 'nurse', hireDate }] });
  await post('admin', { action: 'hr_hire_save', confirmed: true, rows: [{ userId: 'worker', hireDate }] });
  // 오늘 쓴 연차는 달력의 해가 아니라 입사일부터 센 해에서 빠진다.
  run("INSERT INTO documents(id,org_id,author_id,kind,title,body,approvers,status,created_at,updated_at) VALUES('d','org','worker','연차 신청','연차','','[]','approved','2026','2026')");
  run("INSERT INTO hr_requests(id,org_id,user_id,doc_id,type,start,end,work_date,break_minutes,minutes) VALUES('h','org','worker','d','leave',?,?,?,60,480)", today + 'T09:00', today + 'T18:00', today);
  const b = (await read('worker')).modules.hrAdvanced.balances.find(x => x.user_id === 'worker' && x.year === now);
  assert.deepEqual([b.approved, b.remaining], [480, given.minutes - 480]);
});
