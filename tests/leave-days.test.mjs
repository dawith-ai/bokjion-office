import assert from 'node:assert/strict';
import { request } from 'node:http';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { processOffice } from '../lib/office.mjs';
import { addDays } from '../lib/work-rules.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';
import { startServer } from '../selfhost/server.mjs';

const org = 'org', today = new Date(Date.now() + 32400000).toISOString().slice(0, 10);
function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...args) => sqlite.prepare(sql).run(...args), all = (sql, ...args) => sqlite.prepare(sql).all(...args).map(x => ({ ...x }));
  run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', org, org, '2020-01-01T00:00:00.000Z');
  for (const [id, role] of [['boss', 'admin'], ['worker', 'staff'], ['nurse', 'staff']]) run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', org, id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite);
  const call = async (who, b, status = 200) => {
    const r = await processOffice(new Request('https://t.local/api/office?org=' + org, b ? { method: 'POST', headers: { origin: 'https://t.local', 'content-type': 'application/json' }, body: JSON.stringify(b) } : {}), db, { id: who, email: who + '@example.org', name: who });
    const body = await r.json(); assert.equal(r.status, status, JSON.stringify([b, body])); return body;
  };
  let version = 0;
  const set = (section, value) => call('boss', { action: 'org_settings_save', section, value, version: version++ });
  const balance = async (who, year) => (await call(who)).modules.hrAdvanced.balances.find(x => x.year === year);
  return { run, all, call, set, balance };
}
const leave = b => ({ action: 'hr_submit', type: 'leave', reason: '가족 여행', approvers: ['boss'], ...b });

test('one request covers several days, skips days off and uses planned hours', async t => {
  const o = office(t);
  await o.set('holidays', [{ date: '2027-03-01', name: '삼일절' }]);
  await o.call('boss', { action: 'hr_allocate', userId: 'worker', year: 2027, minutes: 5 * 480, version: 0, reason: '부여' });
  // 2월 26일 금요일 ~ 3월 3일 수요일: 주말과 3월 1일을 빼면 사흘
  const span = { workDate: '2027-02-26', endDate: '2027-03-03' };
  assert.deepEqual(await o.call('worker', { action: 'leave_days', ...span }), { days: ['2027-02-26', '2027-03-02', '2027-03-03'], minutes: 1440 });
  const { id } = await o.call('worker', leave(span), 201);
  assert.deepEqual(o.all('SELECT title FROM documents'), [{ title: '휴가 신청 2027-02-26 ~ 2027-03-03' }]);
  assert.deepEqual(o.all('SELECT work_date,start,end,minutes FROM hr_requests ORDER BY work_date').map(x => Object.values(x).join(' ')),
    ['2027-02-26', '2027-03-02', '2027-03-03'].map(d => `${d} ${d}T09:00 ${d}T18:00 480`));
  assert.equal((await o.balance('worker', 2027)).pending, 1440);
  const sums = await Promise.all(['2027-02', '2027-03'].map(async month => (await o.call('worker', { action: 'hr_month_summary', month })).rows[0]));
  assert.deepEqual(sums.map(x => [x.leave_pending_count, x.leave_pending_minutes]), [[1, 480], [1, 960]]);
  await o.call('worker', leave({ workDate: '2027-03-02', start: '14:00', end: '18:00', breakMinutes: 0 }), 409);
  await o.call('worker', leave({ workDate: '2027-03-03', endDate: '2027-03-04' }), 409);
  await o.call('worker', leave({ workDate: '2027-03-08', endDate: '2027-03-10' }), 409);
  assert.equal(o.all('SELECT 1 FROM documents').length, 1);
  await o.call('boss', { action: 'reject', id, version: 1, note: '다시' });
  assert.equal((await o.balance('worker', 2027)).remaining, 5 * 480);
  await o.call('worker', leave(span), 201);
  for (const b of [{ workDate: '2027-02-27', endDate: '2027-03-01' }, { workDate: '2027-03-05', endDate: '2027-03-04' }, { workDate: '2027-03-05', endDate: '2027-05-05' }, { workDate: '2027-03-05', endDate: '2027-02-30' },
    { workDate: '2026-12-31', endDate: '2027-01-04' }]) await o.call('worker', leave(b), 400);
});

test('shift workers take leave on rostered days only', async t => {
  const o = office(t);
  await o.set('shifts', [{ id: 'night', name: '야간', start: '18:00', end: '09:00', breakMinutes: 420 }]);
  await o.set('shiftWorkers', ['nurse']);
  await o.call('boss', { action: 'hr_allocate', userId: 'nurse', year: 2027, minutes: 4800, version: 0, reason: '부여' });
  await o.call('nurse', { action: 'leave_days', workDate: '2027-05-01', endDate: '2027-05-04' }, 400);
  await o.call('boss', { action: 'roster_save', cells: [1, 3].map(d => ({ userId: 'nurse', date: '2027-05-0' + d, shiftId: 'night', before: '' })) });
  await o.call('nurse', leave({ workDate: '2027-05-01', endDate: '2027-05-04' }), 201);
  assert.deepEqual(o.all('SELECT start,end,minutes FROM hr_requests ORDER BY start').map(x => Object.values(x).join(' ')), ['2027-05-01T18:00 2027-05-02T09:00 480', '2027-05-03T18:00 2027-05-04T09:00 480']);
});

test('a forgotten clock-out does not stop the next day and is fixed by a correction', async t => {
  const o = office(t), day = addDays(today, -1), older = addDays(today, -3);
  const open = d => o.run('INSERT INTO attendance VALUES(?,?,?,?,NULL)', org, 'worker', d, d + 'T00:00:00.000Z'), rows = () => o.all('SELECT work_date,check_out FROM attendance ORDER BY work_date');
  open(older); open(day);
  await o.call('worker', { action: 'attendance_in' }, 409);
  await o.call('worker', { action: 'attendance_in', leaveOpen: true });
  await o.call('worker', { action: 'attendance_in', leaveOpen: true }, 409);
  await o.call('worker', { action: 'attendance_out' });
  assert.deepEqual(rows().map(x => !!x.check_out), [false, false, true]);
  await o.call('worker', { action: 'attendance_out' }, 409);
  // 더 앞의 누락이 남아 있어도 어제 것을 먼저 고칠 수 있다
  const { id } = await o.call('worker', { action: 'hr_correction', workDate: day, start: '09:00', end: '18:00', reason: '퇴근을 못 눌렀습니다', approvers: ['boss'] }, 201);
  await o.call('boss', { action: 'approve', id, version: 1, note: '' });
  await o.call('boss', { action: 'hr_correction_apply', id });
  assert.equal(rows()[1].check_out, day + 'T09:00:00.000Z');
});

test('large text answers are compressed only for browsers that ask', async t => {
  const { server, url } = await startServer({ path: ':memory:', port: 0, backups: false });
  t.after(() => new Promise(done => server.close(done)));
  const get = (path, encoding, method = 'GET') => new Promise((ok, no) => request(url + path, { method, agent: false, headers: encoding ? { 'accept-encoding': encoding } : {} }, async r => {
    const parts = []; for await (const x of r) parts.push(x); ok({ headers: r.headers, body: Buffer.concat(parts) });
  }).on('error', no).end());
  const plain = await get('/office/office.js'), packed = await get('/office/office.js', 'gzip, br');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(packed.headers['content-encoding'], 'gzip');
  assert.equal(Number(packed.headers['content-length']), packed.body.length);
  assert.ok(packed.body.length * 2 < plain.body.length);
  assert.deepEqual(gunzipSync(packed.body), plain.body);
  assert.equal((await get('/office/office.js', 'gzip;q=0')).headers['content-encoding'], undefined);
  assert.equal((await get('/brand/dawith-ci.webp', 'gzip')).headers['content-encoding'], undefined);
  assert.equal((await get('/office/office.js', 'gzip', 'HEAD')).body.length, 0);
});
