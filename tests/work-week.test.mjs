import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weekLoad, weekStart } from '../lib/work-week.mjs';

const workHours = { start: '09:00', end: '18:00', breakMinutes: 60 }, start = '2026-12-21';
const at = local => Date.parse(local + ':00+09:00');
const clock = (day, a = '09:00', b = '18:00') => ({ work_date: day, check_in: new Date(at(day + 'T' + a)).toISOString(), check_out: b && new Date(at(day + 'T' + b)).toISOString() });
const ask = (type, day, a, b, minutes, extra = {}) => ({ id: type + day, type, status: 'approved', start: day + 'T' + a, end: day + 'T' + b, minutes, ...extra });
const load = (now, attendance = [], requests = [], hours = workHours) => weekLoad({ start, now: at(now), workHours: hours, attendance, requests });

test('weeks run Monday to Sunday', () => {
  assert.deepEqual(['2026-12-21', '2026-12-27', '2027-01-01'].map(weekStart), ['2026-12-21', '2026-12-21', '2026-12-28']);
});
test('a plain week is 40 hours, and evenings bring it to exactly 52', () => {
  assert.deepEqual(load('2026-12-21T08:00'), { recorded: 0, expected: 2400 });
  const evenings = [21, 22, 23, 24].map(d => ask('overtime', '2026-12-' + d, '18:00', '21:00', 180));
  assert.equal(load('2026-12-21T08:00', [], evenings).expected, 3120);
});
test('overtime already inside the clocked stay is not counted twice', () => {
  const late = clock('2026-12-21', '09:00', '21:00'), request = ask('overtime', '2026-12-21', '18:00', '21:00', 180);
  assert.equal(load('2026-12-22T00:00', [late], [request]).recorded, 660);
  assert.equal(load('2026-12-22T00:00', [clock('2026-12-21', '09:00', '19:30')], [request]).recorded, 570 + 90);
});
test('a result report replaces its request; rejected requests do not count', () => {
  const request = ask('overtime', '2026-12-26', '10:00', '14:00', 240), report = ask('report', '2026-12-26', '10:00', '12:00', 120, { parent_id: request.id });
  assert.equal(load('2026-12-27T00:00', [], [request, report]).expected, 120);
  assert.equal(load('2026-12-27T00:00', [], [{ ...request, status: 'rejected' }]).expected, 0);
});
test('leave lowers the forecast and days without a record are not assumed worked', () => {
  assert.equal(load('2026-12-21T08:00', [], [ask('leave', '2026-12-23', '09:00', '18:00', 480)]).expected, 1920);
  assert.equal(load('2026-12-24T08:00').expected, 960);
});
test('a forgotten clock-out does not grow all week, an open shift does', () => {
  const open = clock('2026-12-21', '09:00', null);
  assert.equal(load('2026-12-25T20:00', [open]).recorded, 480);
  // 다음 날 아침에 봐도 밤새 일한 것으로 세지 않고, 야간 근무 중이면 계속 센다.
  assert.equal(load('2026-12-22T08:50', [open]).recorded, 480);
  assert.equal(load('2026-12-22T05:00', [clock('2026-12-21', '21:00', null)]).recorded, 450);
  assert.equal(load('2026-12-21T12:00', [open]).recorded, 180);
  assert.equal(load('2026-12-21T12:00', [open]).expected, 2400);
});
test('short stays lose only the legal minimum break', () => {
  const stay = end => load('2026-12-27T20:00', [clock('2026-12-21', '09:00', end)]).recorded;
  assert.deepEqual([stay('13:00'), stay('14:00'), stay('18:00')], [240, 270, 480]);
});
test('a shift worker is counted from records only, across nights and 24-hour shifts', () => {
  const shift = (now, attendance, requests = []) => weekLoad({ start, now: at(now), workHours, attendance, requests, shift: true });
  assert.deepEqual(shift('2026-12-21T08:00', []), { recorded: 0, expected: 0 });
  const nights = [{ ...clock('2026-12-21', '21:00'), check_out: new Date(at('2026-12-22T09:00')).toISOString() },
    { ...clock('2026-12-26', '21:00'), check_out: new Date(at('2026-12-27T09:00')).toISOString() }];
  assert.deepEqual(shift('2026-12-27T20:00', nights), { recorded: 1320, expected: 1320 });
  assert.equal(shift('2026-12-22T20:00', [clock('2026-12-21', '21:00', null)]).expected, 23 * 60 - 60);
  assert.equal(shift('2026-12-24T20:00', [clock('2026-12-21', '21:00', null)]).recorded, 480);
  assert.equal(shift('2026-12-22T08:00', [], [ask('overtime', '2026-12-26', '10:00', '14:00', 240)]).expected, 240);
});
