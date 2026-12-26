import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { processOffice } from '../lib/office.mjs';
import { computeSlip, nightMinutes, suggestInput, suggestRates } from '../lib/payroll.mjs';
import { workRuleDefaults } from '../lib/work-rules.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const org = 'org', at = '2026-01-01T00:00:00.000Z', month = '2026-09';
const zero = (of = 30) => ({ part: { days: of, of }, work: 0, rest: 0, extra: 0, night: 0, holiday: 0, holidayOver: 0, unpaid: 0, adds: [], cuts: [], fixed: { pension: null, health: null, care: null, employment: null, tax: null, localTax: null } });
const profile = (more = {}) => ({ kind: 'month', base: 2500000, hours: 209, items: [{ name: '식대', amount: 200000, taxfree: true, ordinary: true }], pension: true, pensionBase: null, health: true, healthBase: null, employment: true, tax: 41630, cuts: [], ...more });
const amounts = list => Object.fromEntries(list.map(x => [x.name, x.amount])), rates = suggestRates(month);

test('korean holidays follow the substitute rules', () => {
  const { koreanHolidays, lunarHolidays } = runInNewContext(readFileSync('public/office/holidays.js', 'utf8') + ';({koreanHolidays,lunarHolidays})', { document: { addEventListener() {} } });
  const extra = y => JSON.stringify(koreanHolidays(y).filter(x => x.name.startsWith('대체')).map(x => x.date.slice(5)));
  assert.equal(extra(2026), '["03-02","05-25","08-17","10-05"]');
  assert.equal(extra(2027), '["02-09","05-03","07-19","08-16","10-04","10-11","12-27"]');
  assert.equal(extra(2028), '["10-05"]', '평일에 겹친 추석과 개천절은 하루만 대체한다');
  assert.equal(extra(2036), '["01-30","03-03","05-06","10-06","10-07"]', '대체일이 겹치면 다음 날로 간다');
  // 표에 적은 음력 날짜를 ICU 달력으로 확인한다.
  const lunar = new Intl.DateTimeFormat('en-u-ca-dangi', { month: 'numeric', day: 'numeric', timeZone: 'UTC' });
  for (const [y, list] of Object.entries(lunarHolidays)) list.forEach((d, i) => assert.equal(lunar.format(new Date(y + '-' + d + 'T00:00:00Z')), ['1/1', '4/8', '8/15'][i], y + '-' + d));
  assert.equal(koreanHolidays(2050).length, 0);
});

test('a monthly slip adds overtime and takes half of each premium', () => {
  const s = computeSlip(profile(), rates, { ...zero(), extra: 600, night: 120, holiday: 480, holidayOver: 60 });
  assert.equal(s.hourly, 12919);
  assert.deepEqual(amounts(s.pay), { 기본급: 2500000, 식대: 200000, 연장근로수당: 193785, 휴일근로수당: 155028, '휴일근로수당 (8시간 넘은 시간)': 25838, 야간근로수당: 12919 });
  assert.equal(s.gross - s.taxable, 200000);
  const plain = computeSlip(profile(), rates, { ...zero(), extra: 600 });
  assert.deepEqual(amounts(plain.cuts), { 국민연금: 127910, 건강보험: 96840, 장기요양보험: 12720, 고용보험: 24240, 소득세: 41630, 지방소득세: 4160 });
  assert.equal(plain.net, plain.gross - plain.deduct);
  assert.match(plain.pay[2].how, /12,919원 × 1.5 × 10시간/);
  assert.equal(amounts(plain.employer)['고용안정·직업능력개발'], 6730);
  // 5명 미만은 가산하지 않고 야간 가산도 없다.
  assert.deepEqual(amounts(computeSlip(profile(), { ...rates, premium: false }, { ...zero(), extra: 600, night: 600 }).pay), { 기본급: 2500000, 식대: 200000, 연장근로수당: 129190 });
});
test('ceilings, reported bases, notices and exemptions', () => {
  assert.equal(amounts(computeSlip(profile({ base: 9000000 }), rates, zero()).cuts).국민연금, 313020);
  assert.equal(amounts(computeSlip(profile({ base: 100000, items: [] }), rates, zero()).cuts).국민연금, 19470);
  const s = computeSlip(profile({ pensionBase: 2000900, healthBase: 2000000, employment: false }), rates, { ...zero(), fixed: { ...zero().fixed, tax: 0 } });
  assert.deepEqual(amounts(s.cuts), { 국민연금: 95000, 건강보험: 71900, 장기요양보험: 9440 });
  const typed = computeSlip(profile(), rates, { ...zero(), fixed: { ...zero().fixed, health: 100000 }, cuts: [{ name: '연말정산', amount: -50000 }] });
  assert.equal(amounts(typed.cuts).건강보험, 100000); assert.equal(amounts(typed.cuts).연말정산, -50000); assert.equal(amounts(typed.employer).건강보험, 100000);
});
test('part months, unpaid leave, hourly staff and the minimum wage', () => {
  const s = computeSlip(profile(), rates, { ...zero(), part: { days: 16, of: 30 }, unpaid: 480 });
  assert.equal(amounts(s.pay).기본급, 1333334); assert.equal(amounts(s.pay).무급휴가, -103352);
  assert.equal(computeSlip(profile(), rates, { ...zero(), unpaid: 44640 }).gross, 0);
  const h = computeSlip(profile({ kind: 'hour', base: 10320, items: [] }), rates, { ...zero(), work: 4800, rest: 960 });
  assert.deepEqual(amounts(h.pay), { 기본급: 825600, 주휴수당: 165120 }); assert.equal(h.low, false);
  assert.equal(computeSlip(profile({ base: 1900000 }), rates, zero()).low, true);
});
test('statutory pension rates climb until 2033', () => {
  assert.deepEqual([2026, 2027, 2032, 2033, 2040].map(y => suggestRates(y + '-01').pension), [95000, 100000, 125000, 130000, 130000]);
  const pick = m => { const x = suggestRates(m); return [x.pensionMin, x.pensionMax, x.health, x.care, x.minWage, x.known]; };
  assert.deepEqual(pick('2026-06'), [400000, 6370000, 71900, 9448, 10320, true]); assert.deepEqual(pick('2027-01'), [410000, 6590000, 71900, 9994, 10700, true]); assert.deepEqual(pick('2028-01').slice(4), [0, false]);
});
test('night minutes cover both sides of midnight', () => {
  assert.equal(nightMinutes(1080, 300, 0), 60);        // 18:00~23:00
  assert.equal(nightMinutes(1320, 480, 0), 480);       // 22:00~06:00
  assert.equal(nightMinutes(300, 240, 0), 60);         // 05:00~09:00
  assert.equal(nightMinutes(1260, 720, 60), 480);      // 21:00~09:00
  assert.equal(nightMinutes(540, 1440, 60), 480);      // 24시간
  assert.equal(nightMinutes(1320, 480, 60), 420);      // 쉬는 시간이 밤에만 있다
});
test('suggestions read rosters, holidays and hire dates', () => {
  const settings = { ...workRuleDefaults(), workHours: { start: '09:00', end: '18:00', breakMinutes: 60 }, shiftWorkers: ['s'], holidays: [{ date: '2026-09-25', name: '추석' }], shifts: [{ id: 'n', name: '야간', start: '22:00', end: '08:00', breakMinutes: 60 }] };
  const base = { month, settings, profile: profile(), reports: [], leaves: [], roster: new Map() };
  const report = (d, a, b, min) => ({ work_date: d, start: d + 'T' + a, end: d + 'T' + b, break_minutes: 0, minutes: min });
  const o = suggestInput({ ...base, userId: 'a', mode: 'pay', reports: [report('2026-09-01', '18:00', '23:00', 300), report('2026-09-05', '10:00', '12:00', 120), report('2026-09-06', '09:00', '19:00', 600), report('2026-09-25', '09:00', '10:00', 60)] }).input;
  assert.deepEqual([o.extra, o.night, o.holiday, o.holidayOver], [420, 60, 540, 120]);
  const off = suggestInput({ ...base, userId: 'a', mode: 'time_off', reports: [report('2026-09-01', '18:00', '20:00', 120)] });
  assert.equal(off.input.extra, 0); assert.match(off.notes[0], /보상휴가/);
  const hired = suggestInput({ ...base, userId: 'a', hire: '2026-09-15' }).input;
  assert.deepEqual([hired.part.days, hired.fixed.pension, hired.fixed.employment], [16, 0, null]);
  const night = suggestInput({ ...base, userId: 's', roster: new Map([['2026-09-24', 'n'], ['2026-09-25', 'n']]), leaves: [{ work_date: '2026-09-24', minutes: 540, pay: 'unpaid' }] });
  assert.equal(night.input.night, 480);
  const hourOff = suggestInput({ ...base, userId: 's', roster: new Map([['2026-09-24', 'n']]), leaves: [{ work_date: '2026-09-24', minutes: 60, pay: '' }] }).input; assert.equal(hourOff.night, 480, '한 시간 쉬어도 밤에 일한 시간은 남는다'); assert.equal(night.input.unpaid, 540); assert.match(night.notes.join(), /공휴일에 근무표가 있는 날이 1일/);
  const hourly = suggestInput({ ...base, userId: 'a', profile: profile({ kind: 'hour' }) }).input;
  assert.equal(hourly.work, 22 * 480, '유급 공휴일 하루가 들어간다'); assert.equal(hourly.rest, 4 * 480);
  assert.equal(suggestInput({ ...base, userId: 'a', premium: false, profile: profile({ kind: 'hour' }) }).input.work, 21 * 480);
  const shiftHour = suggestInput({ ...base, userId: 's', profile: profile({ kind: 'hour' }), roster: new Map(Array.from({ length: 10 }, (_, i) => ['2026-09-' + String(i + 1).padStart(2, '0'), 'n'])) }).input;
  assert.equal(shiftHour.work, 5400); assert.equal(shiftHour.rest, 252 * 4);
  assert.equal(suggestInput({ ...base, userId: 'a', reports: [report('2026-09-01', '18:00', '20:00', 120)] }).unset, 120);
  assert.match(suggestInput({ ...base, userId: 'a', mode: 'pay', reports: [report('2026-09-05', '08:00', '18:00', 600)] }).notes.join(), /주휴일/);
});

function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...a) => sqlite.prepare(sql).run(...a), get = (sql, ...a) => sqlite.prepare(sql).get(...a);
  for (const o of [org, 'other']) run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', o, o, at);
  for (const [o, id, role] of [[org, 'boss', 'admin'], [org, 'money', 'finance'], [org, 'lead', 'manager'], [org, 'worker', 'staff'], ['other', 'alien', 'finance']]) run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', o, id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite);
  const request = async (who, init, o) => { const r = await processOffice(new Request('https://t.local/api/office?org=' + o, init), db, { id: who, email: who + '@example.org', name: who }); return [r.status, await r.json()]; };
  const call = async (who, b, status = 200, o = org) => { const [got, body] = await request(who, { method: 'POST', headers: { origin: 'https://t.local', 'content-type': 'application/json' }, body: JSON.stringify(b) }, o); assert.equal(got, status, JSON.stringify([b.action, body])); return body; };
  return { run, get, call, raw: (who, query) => request(who, {}, org + query), view: async who => (await request(who, {}, org))[1] };
}

test('payroll goes from rates to a confirmed slip only its owner can open', async t => {
  const o = office(t), save = (userId, more, status = 200, version = 0) => o.call('money', { action: 'pay_profile_save', userId, fromMonth: '2026-01', version, profile: profile(more) }, status);
  const make = (version, status = 200) => o.call('money', { action: 'pay_make', month, payDay: '2026-09-25', version }, status), read = who => o.call(who, { action: 'pay_read', month });
  for (const who of ['lead', 'worker']) await o.call(who, { action: 'pay_read', month }, 403);
  await make(0, 400);
  await o.call('money', { action: 'pay_rates_save', fromMonth: '2026-01', version: 0, rates });
  await o.call('money', { action: 'pay_rates_save', fromMonth: '2026-01', version: 0, rates }, 409);
  await o.call('money', { action: 'pay_rates_save', fromMonth: '2026-02', version: 0, rates: { ...rates, pensionMax: 1 } }, 400);
  await make(0, 400);
  await save('worker'); await save('lead', { base: 3000000 }); await save('worker', { base: 0 }, 400, 1); await save('alien', {}, 404);
  await save('worker', { items: [{ name: '식대', amount: 1 }, { name: '식대', amount: 2 }] }, 400, 1);

  // 승인된 결과보고만, 수당으로 정했을 때만 들어간다.
  const report = (id, status) => { o.run("INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at) VALUES(?,?,'worker','보고','초과근무','',?,'[\"lead\"]',1,1,?,?)", id, org, status, at, at); o.run("INSERT INTO hr_requests(id,org_id,user_id,doc_id,type,work_date,start,end,break_minutes,minutes) VALUES(?,?,'worker',?,'report','2026-09-01','2026-09-01T18:00','2026-09-01T20:00',0,120)", 'h' + id, org, id); };
  report('r1', 'approved'); report('r2', 'pending'); o.run("INSERT INTO overtime_modes VALUES(?,'worker',?,'pay',1)", org, month);
  await make(0); await make(0, 409);
  let r = await read('boss'), slip = id => r.people.find(x => x.user_id === id).slip;
  assert.equal(slip('worker').input.extra, 120); assert.equal(slip('boss'), null); assert.equal(r.state.status, 'draft');

  // 기준이 바뀌면 확정하지 못하고, 다시 계산해도 넣어 둔 값은 남는다.
  const input = { ...slip('worker').input, adds: [{ name: '명절수당', amount: 100000, taxfree: false }] };
  await o.call('money', { action: 'pay_slip_save', month, userId: 'worker', version: 1, input });
  await o.call('money', { action: 'pay_slip_save', month, userId: 'worker', version: 1, input }, 409);
  await o.call('money', { action: 'pay_slip_save', month, userId: 'worker', version: 2, input: { ...input, extra: -1 } }, 400);
  await o.call('money', { action: 'pay_slip_save', month, userId: 'worker', version: 2, input: { ...input, part: { days: 31 } } }, 400);
  await save('worker', { base: 2600000 }, 200, 1);
  r = await read('money'); assert.equal(slip('worker').changed, true); assert.equal(r.state.version, 2);
  await o.call('money', { action: 'pay_confirm', month, version: 2 }, 409);
  assert.equal((await o.view('worker')).payroll.mine.length, 0); await o.call('worker', { action: 'pay_mine', month }, 404);
  await make(2); r = await read('money');
  assert.equal(slip('worker').changed, false); assert.equal(amounts(slip('worker').body.pay).명절수당, 100000); assert.equal(amounts(slip('worker').body.pay).기본급, 2600000);
  await o.call('money', { action: 'pay_confirm', month, version: 2 }, 409);
  await o.call('money', { action: 'pay_confirm', month, version: 3 });

  const news = async who => { const [, body] = await o.raw(who, '&notices=1&since=2026-01-01T00:00:00.000Z'); return body.items.filter(x => x.kind === 'pay').map(x => x.title); };
  assert.deepEqual(await news('worker'), ['2026년 9월 급여명세서']); assert.deepEqual(await news('boss'), []);
  // 확정하면 고칠 수 없고, 본인 것만 보이고, 읽은 때가 남는다.
  await o.call('money', { action: 'pay_slip_save', month, userId: 'worker', version: 3, input }, 409); await make(4, 409);
  await o.call('money', { action: 'pay_slip_delete', month, userId: 'worker', version: 3 }, 409);
  assert.throws(() => o.run("UPDATE pay_slips SET body='{}'"), /PAY_MONTH_CONFIRMED/);
  const mine = await o.call('worker', { action: 'pay_mine', month, userId: 'lead' });
  assert.equal(mine.userId, 'worker'); assert.equal(amounts(mine.body.pay).기본급, 2600000);
  assert.equal((await o.view('worker')).payroll.manager, false); assert.ok((await o.view('worker')).payroll.mine[0].read_at); assert.deepEqual(await news('worker'), []); assert.equal((await o.view('lead')).payroll.mine[0].read_at, null);
  await o.call('boss', { action: 'pay_mine', month }, 404); await o.call('alien', { action: 'pay_read', month }, 403);
  await save('worker', { base: 2700000 }, 200, 2); r = await read('money'); assert.equal(slip('worker').changed, false, '확정한 달은 그때 금액 그대로다');

  // 다시 여는 것은 관리자만 하고, 열면 직원에게 보이지 않는다.
  await o.call('money', { action: 'pay_reopen', month, version: 4, reason: '잘못' }, 403);
  await o.call('boss', { action: 'pay_reopen', month, version: 4, reason: '수당 빠짐' });
  await o.call('worker', { action: 'pay_mine', month }, 404); assert.equal(o.get("SELECT count(*) n FROM pay_slips WHERE read_at IS NOT NULL").n, 0);
  await o.call('money', { action: 'pay_slip_delete', month, userId: 'lead', version: 1 }); r = await read('money'); assert.equal(slip('lead'), null);
  // 기록에는 금액이 없다.
  const audit = (await o.view('boss')).audit.filter(x => /급여/.test(x.action)); assert.ok(audit.some(x => x.action === '급여 확정 풀기')); assert.ok(audit.every(x => !/\d{5,}/.test(x.detail)));
});

test('attendance that changes after the draft is never silently dropped', async t => {
  const o = office(t), read = async (m = month) => { const r = await o.call('money', { action: 'pay_read', month: m }); return Object.assign(r, { of: id => r.people.find(x => x.user_id === id) }); };
  const make = (version, more = {}) => o.call('money', { action: 'pay_make', month, payDay: '2026-09-25', version, ...more });
  let n = 0; const report = day => { const id = 'r' + ++n; o.run("INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at) VALUES(?,?,'worker','보고','초과근무','','approved','[\"lead\"]',1,1,?,?)", id, org, at, at); o.run("INSERT INTO hr_requests(id,org_id,user_id,doc_id,type,work_date,start,end,break_minutes,minutes) VALUES(?,?,'worker',?,'report',?,?,?,0,60)", 'h' + id, org, id, day, day + 'T18:00', day + 'T19:00'); };
  await o.call('money', { action: 'pay_rates_save', fromMonth: '2026-01', version: 0, rates });
  await o.call('money', { action: 'pay_rates_save', fromMonth: '2026-02', version: 0, rates: { ...rates, care: 131400 } }, 400); await o.call('money', { action: 'pay_rates_save', fromMonth: '2025-12', version: 0, rates }, 400);
  for (const userId of ['worker', 'lead']) await o.call('money', { action: 'pay_profile_save', userId, fromMonth: '2026-01', version: 0, profile: profile() });
  await make(0); report('2026-09-01');
  let r = await read(); assert.equal(r.of('worker').suggestion.unset, 60, '보상 방식이 없으면 넣지 않고 알린다'); assert.equal(r.of('worker').slip.drift, false);
  o.run("INSERT INTO overtime_modes VALUES(?,'worker',?,'pay',1)", org, month);
  r = await read(); assert.equal(r.of('worker').slip.drift, true); await o.call('money', { action: 'pay_confirm', month, version: 1 }, 409);
  await make(1); r = await read(); assert.equal(r.of('worker').slip.input.extra, 60); assert.equal(r.of('worker').slip.drift, false);
  // 손으로 고친 시간은 다시 계산해도 지키고, 근태가 또 바뀌면 알린다.
  const put = async (extra, more = {}) => { const w = (await read()).of('worker'); await o.call('money', { action: 'pay_slip_save', month, userId: 'worker', version: w.slip.version, seen: w.suggestion.seen, input: { ...w.slip.input, extra }, ...more }); };
  await put(90); r = await read(); assert.equal(r.of('worker').slip.drift, false); report('2026-09-02');
  await make(r.state.version); r = await read(); assert.equal(r.of('worker').slip.input.extra, 90); assert.equal(r.of('worker').slip.drift, true);
  await o.call('money', { action: 'pay_confirm', month, version: r.state.version }, 409);
  await put(90); assert.equal((await read()).of('worker').slip.drift, true, '시간을 그대로 두고 저장하면 아직 모르는 것으로 본다'); await put(90, { keepTimes: true }); assert.equal((await read()).of('worker').slip.drift, false); await put(150);
  // 입사일이 바뀌면 첫 달에 내지 않는 보험료도 함께 바뀐다.
  o.run("INSERT INTO member_hires VALUES(?,'lead','2026-09-15')", org); r = await read(); await make(r.state.version); r = await read(); assert.equal(r.of('lead').slip.input.part.days, 16); assert.equal(r.of('lead').slip.input.fixed.pension, 0);
  o.run("DELETE FROM member_hires"); await make(r.state.version); r = await read(); assert.equal(r.of('lead').slip.input.fixed.pension, null); assert.equal(r.of('lead').slip.input.part.days, 30);
  // 초안을 만들기 전에 퇴직한 직원은 골라서 넣는다.
  o.run("UPDATE members SET role='retired' WHERE user_id='lead'"); r = await read(); await o.call('money', { action: 'pay_slip_delete', month, userId: 'lead', version: r.of('lead').slip.version });
  r = await read(); await make(r.state.version); r = await read(); assert.equal(r.of('lead').slip, null);
  await make(r.state.version, { include: ['lead', 'alien'] }); r = await read(); assert.equal(r.of('lead').slip.body.gross, 2700000); assert.equal(r.people.length, 4);
  await o.call('money', { action: 'pay_confirm', month, version: r.state.version });
  // 근무시간 설정만 바뀐 것은 확정한 달을 흔들지 않는다.
  await o.call('boss', { action: 'org_settings_save', section: 'shifts', version: 0, value: [{ id: 'n', name: '야간', start: '20:00', end: '08:00', breakMinutes: 60 }] }); await o.call('boss', { action: 'org_settings_save', section: 'shiftWorkers', version: 1, value: ['worker'] });
  o.run("INSERT INTO work_rosters VALUES(?,'worker','2026-09-10','n')", org); assert.equal((await read()).of('worker').slip.drift, false);
  // 확정한 뒤 승인된 초과근무는 그 달과 다음 달 화면에서 알린다.
  report('2026-09-28'); assert.equal((await read()).of('worker').slip.drift, true); r = await read('2026-10'); assert.equal(r.of('worker').lateDrift, true); assert.equal(r.of('lead').lateDrift, false); assert.equal(r.of('lead').paidBefore, true);
});

test('confirming refuses a negative net and an empty month; old settings can be removed', async t => {
  const o = office(t);
  await o.call('money', { action: 'pay_confirm', month, version: 0 }, 400); await o.call('money', { action: 'pay_read', month: '2026-13' }, 400); await o.call('money', { action: 'pay_read', month: '2099-01' }, 400);
  await o.call('money', { action: 'pay_rates_save', fromMonth: '2026-01', version: 0, rates });
  await o.call('money', { action: 'pay_profile_save', userId: 'worker', fromMonth: '2026-01', version: 0, profile: profile({ cuts: [{ name: '가불', amount: 9000000 }] }) });
  for (const payDay of ['2026-02-30', '2026-08-31', '2027-01-05']) await o.call('money', { action: 'pay_make', month, payDay, version: 0 }, 400);
  await o.call('money', { action: 'pay_make', month, payDay: '2026-10-05', version: 0 });
  await o.call('money', { action: 'pay_confirm', month, version: 1 }, 400);
  await o.call('money', { action: 'pay_profile_delete', userId: 'worker', fromMonth: '2026-01', version: 1 }); await o.call('money', { action: 'pay_rates_delete', fromMonth: '2026-01', version: 1 });
  const r = await o.call('money', { action: 'pay_read', month }); assert.equal(r.people.find(x => x.user_id === 'worker').slip.changed, true); assert.equal(r.rate, null);
  await o.call('boss', { action: 'org_settings_save', section: 'modules', version: 0, value: { budget: true, accounting: true, performance: true, hr: false } });
  await o.call('money', { action: 'pay_make', month, payDay: '2026-10-05', version: 1 }, 403);
});
