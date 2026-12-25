import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { noticePeriod, noticeWindows } from '../lib/leave-notices.mjs';
import { processOffice } from '../lib/office.mjs';
import { addDays } from '../lib/work-rules.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const org = 'org', png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const png2 = png.replace('Rw0KGgoAAAANSUhEUgAAAAE', 'Rw0KGgoAAAANSUhEUgAAAAI');
const today = new Date(Date.now() + 32400000).toISOString().slice(0, 10), pause = () => new Promise(ok => setTimeout(ok, 3));
function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...args) => sqlite.prepare(sql).run(...args), get = (sql, ...args) => sqlite.prepare(sql).get(...args);
  run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', org, org, '2020-01-01T00:00:00.000Z');
  for (const [id, role] of [['boss', 'admin'], ['lead', 'manager'], ['chief', 'manager'], ['worker', 'staff'], ['peer', 'staff'], ['gone', 'retired']])
    run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', org, id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite);
  const send = async (who, url, options, status) => { const r = await processOffice(new Request(url, options), db, { id: who, email: who + '@example.org', name: who }), body = await r.json(); assert.equal(r.status, status, JSON.stringify([options.body, body])); return body; };
  const call = (who, b, status = 200) => send(who, 'https://t.local/api/office?org=' + org, { method: 'POST', headers: { origin: 'https://t.local', 'content-type': 'application/json' }, body: JSON.stringify(b) }, status);
  const read = (who, extra = '', status = 200) => send(who, 'https://t.local/api/office?org=' + org + extra, {}, status);
  const doc = async (who, id) => (await call(who, { action: 'document_detail', id })).document;
  const approve = async (who, id) => call(who, { action: 'approve', id, version: (await doc(who, id)).version, note: '' });
  const write = (who, approvers) => call(who, { action: 'create_doc', kind: '일반 기안', title: '제목', body: '내용', approvers }, 201);
  return { run, get, call, read, doc, approve, write };
}

test('a stamp applies from the next approval and old documents keep the old one', async t => {
  const o = office(t);
  await o.call('lead', { action: 'stamp_save', image: 'data:image/svg+xml;base64,AAAA' }, 400);
  const before = (await o.write('worker', ['lead'])).id; await o.approve('lead', before); await pause();
  await o.call('lead', { action: 'stamp_save', image: png }); await pause();
  const first = (await o.write('worker', ['lead', 'chief'])).id; await o.approve('lead', first); await pause();
  await o.call('lead', { action: 'stamp_save', image: png2 }); await pause();
  const second = (await o.write('worker', ['lead'])).id;
  assert.deepEqual((await o.doc('worker', second)).stamps, {}, '결재하기 전에는 도장이 나가지 않는다');
  await o.approve('lead', second); await pause();
  await o.call('lead', { action: 'stamp_save', image: '' });
  assert.deepEqual((await o.doc('worker', before)).stamps, {});
  assert.deepEqual((await o.doc('worker', first)).stamps, { lead: png });
  assert.deepEqual((await o.doc('worker', second)).stamps, { lead: png2 });
  assert.equal((await o.read('lead')).myStamp, '');
  assert.equal(JSON.stringify(await o.read('peer')).includes('iVBORw0KGgo'), false);
});

test('notices report my turn, my decided documents and shares once, without my own actions', async t => {
  const o = office(t), start = await o.read('lead', '&notices=1');
  assert.deepEqual([start.items, start.counts.pending], [[], 0]);
  await pause();
  const { id } = await o.write('worker', ['lead', 'chief']);
  const ask = async who => (await o.read(who, '&notices=1&since=' + start.now)).items.map(x => [x.kind, x.id]);
  assert.deepEqual([await ask('lead'), await ask('chief'), await ask('worker')], [[['turn', id]], [], []]);
  await o.approve('lead', id);
  assert.deepEqual([await ask('lead'), await ask('chief')], [[], [['turn', id]]]);
  await o.approve('chief', id);
  assert.deepEqual(await ask('worker'), [['approved', id]]);
  await o.call('worker', { action: 'doc_share_add', id, kind: 'view', userIds: ['peer'] }, 201);
  assert.deepEqual(await ask('peer'), [['shared', id]]);
  await o.call('boss', { action: 'org_settings_save', section: 'approval', version: 0, value: { headUserId: 'chief', selfFinal: true, defaultChain: [] } });
  const own = await o.write('chief', ['chief']); await o.approve('chief', own.id);
  assert.deepEqual(await ask('chief'), [], '내가 올리고 내가 끝낸 문서는 알리지 않는다');
  await o.read('lead', '&notices=1&since=yesterday', 400);
  await o.read('gone', '&notices=1', 403);
});

test('certificates: who may ask, for whom, and what goes on the paper', async t => {
  const o = office(t), ask = (who, b, status = 201) => o.call(who, { action: 'certificate_submit', kind: '재직증명서', purpose: '은행 제출', approvers: ['lead'], ...b }, status);
  await ask('worker', {}, 400);
  await o.call('boss', { action: 'hr_hire_save', rows: [{ userId: 'worker', hireDate: '2020-03-02' }] });
  for (const b of [{ userId: 'peer' }]) await ask('worker', b, 403);
  for (const b of [{ endDate: '2024-01-01' }, { purpose: '' }, { duty: '줄\n바꿈' }]) await ask('worker', b, 400);
  await ask('worker', { kind: '공문' }, 400);
  const { id } = await ask('worker', { duty: '상담' });
  assert.equal((await o.doc('worker', id)).body, '재직증명서\n성명: worker\n입사일: 2020-03-02\n퇴사일: \n소속: \n직위: \n담당 업무: 상담\n용도: 은행 제출\n제출처: ');
  await o.call('boss', { action: 'org_seal_save', seal: png, version: 0 });
  assert.equal('seal' in await o.doc('worker', id), false);
  await o.approve('lead', id);
  assert.equal((await o.doc('worker', id)).seal, png);
  await o.doc('peer', id).then(() => assert.fail(), () => {});
  for (const b of [{}, { kind: '경력증명서', hireDate: '2019-01-01' }, { kind: '경력증명서', endDate: '2024-01-01' }, { kind: '경력증명서', hireDate: '2024-02-01', endDate: '2024-01-01' },
    { kind: '경력증명서', hireDate: '2024-02-01', endDate: addDays(today, 1) }]) await ask('boss', { userId: 'gone', ...b }, 400);
  await ask('boss', { userId: 'worker', kind: '경력증명서', endDate: '2024-01-01' }, 400);
  await ask('boss', { userId: 'gone', kind: '경력증명서', hireDate: '2019-01-01', endDate: '2024-01-01' });
});

test('leave notice windows follow article 61', () => {
  assert.deepEqual(noticeWindows('2026-12-31', false), { first: false, round1: ['2026-07-01', '2026-07-10'], round2: '2026-10-31' });
  assert.deepEqual(noticeWindows('2026-12-31', true), { first: true, round1: ['2026-10-01', '2026-10-10'], round2: '2026-11-30', late1: ['2026-12-01', '2026-12-05'], late2: '2026-12-21' });
  assert.deepEqual(noticePeriod('2020-05-10', 'fiscal', '2026-08-01'), { year: 2026, first: false, end: '2026-12-31' });
  assert.deepEqual(noticePeriod('2020-05-10', 'hire', '2026-05-09'), { year: 2025, first: false, end: '2026-05-09' });
  assert.deepEqual(noticePeriod('2020-05-10', 'hire', '2026-05-10'), { year: 2026, first: false, end: '2027-05-09' });
  assert.deepEqual(noticePeriod('2026-05-10', 'fiscal', '2027-02-01'), { year: 2026, first: true, end: '2027-05-09', firstEnd: '2027-05-09' });
  assert.deepEqual(noticePeriod('2026-03-15', 'fiscal', '2027-01-05').end, noticePeriod('2026-03-15', 'fiscal', '2026-12-20').end);
  assert.deepEqual(noticePeriod('2026-07-01', 'fiscal', '2027-06-30'), { year: 2026, first: true, end: '2027-06-30', firstEnd: '2027-06-30' });
  assert.deepEqual(noticePeriod('2026-10-15', 'fiscal', '2027-07-01'), { year: 2027, first: false, end: '2027-12-31', firstEnd: '2027-10-14' });
  assert.deepEqual(noticePeriod(null, 'hire', '2026-05-10'), { year: 2026, first: false, end: '2026-12-31' });
});

test('leave notices keep who sent, read and answered', async t => {
  const o = office(t), send = (b, status = 200, who = 'boss') => o.call(who, { action: 'leave_notice_send', round: 1, rows: [{ userId: 'worker', minutes: 480 }], ...b }, status);
  await o.call('boss', { action: 'hr_hire_save', rows: [{ userId: 'worker', hireDate: addDays(today, -100) }] });
  await send({}, 403, 'lead');
  for (const b of [{ round: 3 }, { rows: [] }, { rows: [{ userId: 'worker', minutes: 0 }] }, { round: 2 }, { round: 2, rows: [{ userId: 'worker', minutes: 480, dates: [addDays(today, -1)] }] },
    { rows: [{ userId: 'worker', minutes: 1 }, { userId: 'worker', minutes: 1 }] }]) await send(b, 400);
  await send({ rows: [{ userId: 'worker', minutes: 480 }, { userId: 'gone', minutes: 480 }] }, 404);
  assert.equal(o.get('SELECT count(*) n FROM leave_notices').n, 0);
  await send({});
  const mine = async who => (await o.read(who)).modules.leaveNotices.rows;
  const [n] = await mine('worker');
  assert.deepEqual([n.round, n.unused_minutes, n.read_at, n.reply, (await mine('peer')).length], [1, 480, null, null, 0]);
  await o.call('peer', { action: 'leave_notice_read', id: n.id }, 404);
  await o.call('worker', { action: 'leave_notice_read', id: n.id });
  const { read_at } = (await mine('worker'))[0]; await pause();
  await o.call('worker', { action: 'leave_notice_read', id: n.id });
  assert.equal((await mine('worker'))[0].read_at, read_at);
  for (const dates of [[], ['2026-02-30'], [addDays(today, -1)], [addDays(n.period_end, 1)], [today, today]]) await o.call('worker', { action: 'leave_notice_reply', id: n.id, dates }, 400);
  await o.call('worker', { action: 'leave_notice_reply', id: n.id, dates: [addDays(today, 5), addDays(today, 3)] });
  assert.deepEqual((await mine('boss'))[0].reply, [addDays(today, 3), addDays(today, 5)]);
  await send({}, 409);
  await send({ round: 2, rows: [{ userId: 'peer', minutes: 480, dates: [today] }] }, 409);
  assert.deepEqual([(await send({ rows: [{ userId: 'worker', minutes: 480 }, { userId: 'peer', minutes: 480 }] })).sent, o.get('SELECT count(*) n FROM leave_notices').n], [1, 2]);
  await send({ round: 2, rows: [{ userId: 'worker', minutes: 480, dates: [addDays(today, 9)] }] });
  const two = (await mine('worker')).find(x => x.round === 2);
  await o.call('worker', { action: 'leave_notice_reply', id: two.id, dates: [addDays(today, 9)] }, 400);
  assert.equal(o.get("SELECT count(*) n FROM audit WHERE action='연차 사용 안내 확인'").n, 1);
});

test('the calendar hides other people’s leave until the institution shares it', async t => {
  const o = office(t), save = (who, b, status = 200) => o.call(who, { action: 'calendar_save', title: '직원회의', startDate: '2027-03-31', ...b }, status);
  const read = (who, from = '2027-03-01', to = '2027-03-31') => o.call(who, { action: 'calendar_read', from, to });
  for (const b of [{ title: '' }, { startDate: '2027-02-30' }, { endDate: '2027-03-30' }, { endDate: '2028-04-01' }, { endTime: '10:00' }, { startTime: '10:00', endTime: '10:00' }, { startTime: '25:00' }]) await save('worker', b, 400);
  await save('worker', { endDate: '2027-04-02', startTime: '10:00', endTime: '09:00', place: '강당' });
  const [e] = (await read('peer')).events;
  assert.deepEqual([e.title, e.end_date, e.place, e.created_by], ['직원회의', '2027-04-02', '강당', 'worker']);
  assert.equal((await read('peer', '2027-04-02', '2027-04-30')).events.length, 1);
  assert.equal((await read('peer', '2027-04-03', '2027-04-30')).events.length, 0);
  await o.call('peer', { action: 'calendar_read', from: '2027-03-01', to: '2027-04-12' }, 400);
  await save('peer', { id: e.id, version: 1 }, 403); await o.call('peer', { action: 'calendar_delete', id: e.id, version: 1 }, 403);
  await save('worker', { id: e.id, version: 9 }, 409);
  await save('worker', { id: e.id, version: 1, title: '바뀐 회의' }); await o.call('boss', { action: 'calendar_delete', id: e.id, version: 1 }, 409);
  await o.call('boss', { action: 'calendar_delete', id: e.id, version: 2 });
  assert.equal((await read('peer')).events.length, 0);

  const year = Number(today.slice(0, 4)), day = today;
  await o.call('boss', { action: 'hr_allocate', userId: 'worker', year, minutes: 4800, version: 0, reason: '부여' });
  const leave = await o.call('worker', { action: 'hr_submit', type: 'leave', workDate: day, start: '09:00', end: '18:00', breakMinutes: 60, reason: '비밀 사유', approvers: ['lead'] }, 201);
  const leaves = async who => (await read(who, day, day)).leaves;
  assert.equal((await leaves('worker')).length, 0);
  await o.approve('lead', leave.id);
  assert.deepEqual([(await leaves('worker')).length, (await leaves('boss')).length, (await leaves('peer')).length, (await leaves('lead')).length], [1, 1, 0, 0]);
  await o.call('peer', { action: 'org_settings_save', section: 'calendar', version: 0, value: { shareLeave: true } }, 403);
  await o.call('boss', { action: 'org_settings_save', section: 'calendar', version: 0, value: { shareLeave: true } });
  assert.deepEqual(await leaves('peer'), [{ user_id: 'worker', start: day + 'T09:00', end: day + 'T18:00' }]);
});

test('leave notice reminders use the right deadline and Korean dates', () => {
  const c = vm.createContext({ document: { addEventListener() {} } });
  vm.runInContext(`var now,hr=true,data={role:'admin',user:{id:'boss'},modules:{}};
    const koreaToday=()=>now,dayLabel=x=>x,dayAdd=(d,n)=>new Date(Date.parse(d)+n*864e5).toISOString().slice(0,10),orgModuleOn=()=>hr,btn=()=>'';`, c);
  vm.runInContext(fs.readFileSync('public/office/people.js', 'utf8'), c);
  const todos = (first, now, sent, hr = true) => {
    const end = '2026-12-31', rows = sent.map(([round, sent_at]) => ({ user_id: 'a', round, sent_at, period_end: end, reply: null })).reverse();
    Object.assign(c, { now, hr }); Object.assign(c.data.modules, { hrAdvanced: { balances: [{ user_id: 'a', year: 2026, remaining: 480 }] }, leaveNotices: { rows, periods: [{ user_id: 'a', year: 2026, end, ...noticeWindows(end, first) }] } });
    return vm.runInContext("leaveNoticeTodos().map(x=>x[1][0]+(x[2].match(/^[0-9-]{10}/)||[''])[0])", c).join();
  };
  const early = [[1, '2026-07-01T23:30:00.000Z']]; // 한국 시간 7월 2일 아침
  assert.equal(todos(false, '2026-07-01', []), '1');
  assert.equal(todos(false, '2026-07-12', early), '');
  assert.equal(todos(false, '2026-07-13', early), '답2026-10-31');
  assert.equal(todos(false, '2026-07-13', early, false), '');
  const autumn = [[1, '2026-10-01T03:00:00.000Z']], late = [...autumn, [2, '2026-11-20T03:00:00.000Z'], [1, '2026-11-30T23:30:00.000Z']]; // 추가 1차는 한국 시간 12월 1일
  assert.equal(todos(true, '2026-10-20', autumn), '답2026-11-30');
  assert.equal(todos(true, '2026-12-02', autumn), '1');
  assert.equal(todos(true, '2026-12-02', late), '');
  assert.equal(todos(true, '2026-12-12', late), '답2026-12-21');
});
