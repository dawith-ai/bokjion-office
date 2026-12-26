import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processOffice } from '../lib/office.mjs';
import { letterReceiver } from '../lib/letters.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const org = 'org', origin = 'https://t.local', people = [['boss', 'admin'], ['lead', 'manager'], ['money', 'finance'], ['desk', 'staff'], ['worker', 'staff'], ['other', 'staff']];
const today = new Date(Date.now() + 32400000).toISOString().slice(0, 10), year = Number(today.slice(0, 4));
const later = days => new Date(Date.now() + 32400000 + days * 86400000).toISOString().slice(0, 10);
function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...args) => sqlite.prepare(sql).run(...args), all = (sql, ...args) => sqlite.prepare(sql).all(...args).map(x => ({ ...x }));
  run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', org, org, '2020-01-01T00:00:00.000Z');
  for (const [id, role] of people) run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', org, id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite), send = (who, url, options) => processOffice(new Request(url, options), db, { id: who, email: who + '@example.org', name: who });
  const call = async (who, b, status = 200) => {
    const r = await send(who, origin + '/api/office?org=' + org, b ? { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(b) } : {});
    const body = await r.json(); assert.equal(r.status, status, JSON.stringify([who, b, body])); return body;
  };
  const news = async (who, since) => (await (await send(who, origin + '/api/office?org=' + org + '&notices=1&since=' + since)).json()).items;
  const file = async (who, attachment, params, status) => {
    const write = attachment === 'upload' ? { method: 'POST', headers: { origin, 'content-type': 'application/octet-stream' }, body: new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 10]) } : {};
    const r = await send(who, origin + '/api/office?' + new URLSearchParams({ org, attachment, ...params }), write);
    assert.equal(r.status, status, who + ' ' + attachment); return r;
  };
  const receive = (who, b = {}, status = 201) => call(who, { action: 'letter_receive', title: '후원금 사용 결과 제출 안내', sender: '햇살구청 복지정책과', senderNo: '복지정책과-12', receivedOn: today, method: '전자문서', dueOn: later(5), memo: '', approvers: [], ...b }, status);
  const book = async (who, b = {}) => (await call(who, { action: 'letter_book', book: 'in', year, ...b })).rows;
  const clerks = async (value, status = 200) => call('boss', { action: 'org_settings_save', section: 'letterClerks', value, version: all('SELECT version FROM org_settings')[0]?.version ?? 0 }, status);
  const detail = async (who, id, status = 200) => (await call(who, { action: 'document_detail', id }, status)).document;
  const approve = async (who, id) => call(who, { action: 'approve', id, version: (await detail(who, id)).version, note: '' });
  const letter = async (title = '자원봉사 협조 요청', to = '햇살고등학교장') => {
    const { id } = await call('worker', { action: 'create_doc', kind: '공문', title, body: 'DWDOC1:<table><tbody><tr><th>수신</th><td>' + to + '</td></tr></tbody></table><p>내용</p>', approvers: ['lead'] }, 201);
    return id;
  };
  return { run, all, call, news, file, receive, book, clerks, detail, approve, letter };
}

test('a received letter without approval gets a number at once and only its people see it', async t => {
  const o = office(t), { id } = await o.receive('desk', { handlerId: 'worker', memo: '첨부 양식에 적어 낼 것' });
  const [row] = await o.book('worker');
  assert.equal(row.status, 'approved'); assert.match(row.registration_number, new RegExp('^' + year + '-000001$'));
  assert.deepEqual([row.sender, row.sender_no, row.due_on, row.handler_id, row.done_at], ['햇살구청 복지정책과', '복지정책과-12', later(5), 'worker', null]);
  assert.match((await o.detail('worker', id)).body, /^공문 접수\n보낸 곳: 햇살구청 복지정책과\n.*\n.*\n.*\n.*\n담당자: worker\n첨부 양식에 적어 낼 것$/);
  for (const who of ['desk', 'boss']) assert.equal((await o.book(who)).length, 1, who);
  // 부서도 결재도 관계없는 직원에게는 나오지 않는다
  for (const who of ['other', 'money']) { assert.equal((await o.book(who)).length, 0, who); await o.detail(who, id, 404); }
  assert.deepEqual((await o.call('worker')).letters.todo.map(x => x.id), [id]);
  assert.deepEqual((await o.call('desk')).letters.todo, []);
  assert.deepEqual(o.all('SELECT user_id,kind,read_at FROM document_shares'), [{ user_id: 'worker', kind: 'cc', read_at: null }]);
  assert.equal((await o.book('desk', { year: year - 1 })).length, 0);
});

test('a received letter can go through approval first', async t => {
  const o = office(t), { id } = await o.receive('desk', { handlerId: 'worker', approvers: ['lead', 'boss'] });
  assert.equal((await o.detail('worker', id)).status, 'pending', '담당자는 결재 중에도 읽는다');
  assert.match((await o.call('desk', { action: 'letter_cancel', docId: id, reason: '중복' }, 409)).error, /결재 중/);
  await o.approve('lead', id); await o.approve('boss', id);
  assert.equal((await o.detail('desk', id)).status, 'approved');
  // 반려된 접수는 처리할 일에서 빠지고 처리 완료도 되지 않는다
  const back = await o.receive('desk', { handlerId: 'worker', approvers: ['lead'] });
  await o.call('lead', { action: 'reject', id: back.id, version: 1, note: '우리 기관 공문이 아님' });
  assert.deepEqual((await o.call('worker')).letters.todo.map(x => x.id), [id]);
  await o.call('worker', { action: 'letter_done', docId: back.id, done: true }, 409);
  await o.receive('desk', { approvers: ['desk'] }, 400);
});

test('handling, reopening, reassigning and cancelling are checked and logged', async t => {
  const o = office(t), { id } = await o.receive('desk', { handlerId: 'worker' }), act = (who, b, status) => o.call(who, { docId: id, ...b }, status);
  await act('other', { action: 'letter_done', done: true }, 404);
  await act('worker', { action: 'letter_done', done: true, note: '이메일로 제출' });
  await act('worker', { action: 'letter_done', done: true }, 409);
  await act('worker', { action: 'letter_assign', handlerId: 'other', dueOn: '' }, 409);
  assert.deepEqual((await o.book('desk')).map(x => [x.done_by, x.done_note]), [['worker', '이메일로 제출']]);
  await act('worker', { action: 'letter_done', done: false });
  await act('worker', { action: 'letter_assign', handlerId: 'other', dueOn: later(9) });
  assert.deepEqual((await o.call('other')).letters.todo.map(x => [x.id, x.due_on]), [[id, later(9)]]);
  // 담당에서 빠진 직원은 읽을 수는 있어도 처리하지 못한다
  assert.ok(await o.detail('worker', id)); await act('worker', { action: 'letter_done', done: true }, 403);
  await act('other', { action: 'letter_cancel', reason: '잘못' }, 403);
  await act('desk', { action: 'letter_cancel', reason: '두 번 접수함' });
  const [row] = await o.book('desk'); assert.equal(row.status, 'withdrawn'); assert.ok(row.registration_number);
  await act('desk', { action: 'letter_done', done: true }, 409);
  assert.deepEqual((await o.call('other')).letters.todo, []);
  assert.deepEqual(o.all("SELECT action FROM audit WHERE document_id=? ORDER BY rowid", id).map(x => x.action), ['공문 접수', '공문 처리 완료', '공문 다시 열기', '공문 담당 변경', '공문 접수 취소']);
});

test('a letter never disappears with its handler, and a new handler hears about it again', async t => {
  const o = office(t), { id } = await o.receive('desk', { handlerId: 'worker' }), todo = async who => (await o.call(who)).letters.todo.map(x => [x.id, x.lost]);
  const assign = (who, handlerId, dueOn = '') => o.call(who, { action: 'letter_assign', docId: id, handlerId, dueOn });
  const unread = who => o.all('SELECT count(*) n FROM document_shares WHERE user_id=? AND read_at IS NULL', who)[0].n;
  o.run("UPDATE document_shares SET read_at='2026-01-01T00:00:00.000Z'");
  await assign('desk', 'worker', later(2)); assert.equal(unread('worker'), 0, '기한만 바꾸면 다시 알리지 않는다');
  await assign('desk', 'other'); await assign('desk', 'worker'); assert.equal(unread('worker'), 1);
  assert.deepEqual([await todo('worker'), await todo('desk'), await todo('boss')], [[[id, 0]], [], []]);
  await o.call('boss', { action: 'member_retire', userId: 'worker', expectedRole: 'staff' });
  assert.deepEqual([await todo('desk'), await todo('boss'), await todo('other')], [[[id, 1]], [[id, 1]], []]);
  await assign('desk', 'other'); assert.deepEqual([await todo('desk'), await todo('other')], [[], [[id, 0]]]);
});

test('the register groups letters by the year they were registered', async t => {
  const o = office(t); await o.receive('desk', { receivedOn: year - 1 + '-12-30' });
  assert.equal((await o.book('desk', { year: year - 1 })).length, 0);
  const [row] = await o.book('desk'); assert.equal(row.received_on, year - 1 + '-12-30'); assert.ok(row.registration_number.startsWith(year + '-'));
});

test('receiving without approval is not announced as an approval', async t => {
  const o = office(t), since = new Date(Date.now() - 1000).toISOString(); await o.receive('desk', { handlerId: 'worker' });
  const news = async who => (await o.news(who, since)).map(x => x.kind);
  assert.deepEqual(await news('desk'), []); assert.deepEqual(await news('worker'), ['shared']);
});

test('wrong dates, methods and people are refused', async t => {
  const o = office(t);
  for (const b of [{ receivedOn: later(1) }, { receivedOn: '2026-02-30' }, { dueOn: later(-1) }, { method: '비둘기' }, { handlerId: 'nobody' }, { sender: '' }, { title: '' }, { approvers: 'lead' }]) await o.receive('desk', b, 400);
  assert.equal(o.all('SELECT count(*) n FROM documents')[0].n, 0);
  await o.call('desk', { action: 'letter_book', book: 'other', year }, 400);
  await o.call('desk', { action: 'letter_done', docId: 'missing', done: true }, 404);
});

test('sending records belong to approved letters and follow the year they were sent', async t => {
  const o = office(t), id = await o.letter(), sent = { action: 'letter_sent', docId: id, sentOn: today, receiver: '햇살고등학교장', method: '이메일', note: '' };
  await o.call('worker', sent, 409);
  await o.approve('lead', id);
  assert.deepEqual((await o.call('worker')).letters.unsent.map(x => x.id), [id]);
  assert.deepEqual((await o.book('worker', { book: 'out' })).map(x => [x.sent_on, x.receiver, x.approved_on, 'body' in x]), [[null, '햇살고등학교장', today, false]]);
  await o.call('lead', sent, 403); await o.call('other', sent, 404);
  await o.call('worker', { ...sent, sentOn: later(1) }, 400);
  await o.call('worker', sent);
  assert.deepEqual((await o.call('worker')).letters.unsent, []);
  await o.call('worker', { ...sent, method: '우편', note: '등기' });
  assert.deepEqual(o.all('SELECT method,note FROM sent_letters'), [{ method: '우편', note: '등기' }]);
  await o.call('worker', { ...sent, sentOn: year - 1 + '-12-31' });
  assert.equal((await o.book('worker', { book: 'out' })).length, 0);
  assert.equal((await o.book('worker', { book: 'out', year: year - 1 })).length, 1);
  // 받은 공문에는 보낸 기록을, 보낼 공문에는 처리 기록을 남길 수 없다
  const got = await o.receive('worker');
  await o.call('worker', { ...sent, docId: got.id }, 404);
  await o.call('worker', { action: 'letter_done', docId: id, done: true }, 404);
});

test('a register clerk reads received and finished letters with their files, nothing else', async t => {
  const o = office(t), got = await o.receive('worker'), out = await o.letter();
  const other = (await o.call('worker', { action: 'create_doc', kind: '일반 기안', title: '내부', body: '내부', approvers: ['lead'] }, 201)).id;
  const { id: fileId } = await (await o.file('worker', 'upload', { document: got.id, filename: '안내.pdf' }, 201)).json().then(x => x.attachment ?? x);
  await o.file('other', 'download', { document: got.id, id: fileId }, 404);
  await o.clerks(['other']);
  await o.file('other', 'download', { document: got.id, id: fileId }, 200);
  assert.equal((await o.book('other')).length, 1); await o.detail('other', other, 404);
  await o.detail('other', out, 404);
  await o.file('other', 'list', { document: out }, 404);
  await o.approve('lead', out); await o.detail('other', out); await o.file('other', 'list', { document: out }, 200);
  await o.call('other', { action: 'letter_sent', docId: out, sentOn: today, receiver: '학교', method: '팩스' });
  await o.call('other', { action: 'letter_assign', docId: got.id, handlerId: 'desk', dueOn: '' });
  // 담당자에서 빼면 바로 읽지 못한다
  await o.clerks([]); await o.detail('other', got.id, 404); assert.equal((await o.book('other', { book: 'out' })).length, 0);
  await o.clerks(['nobody'], 400);
  await o.clerks(['other', 'desk']);
  await o.call('boss', { action: 'member_retire', userId: 'other', expectedRole: 'staff' });
  assert.deepEqual(JSON.parse(o.all('SELECT body FROM org_settings')[0].body).letterClerks, ['desk']);
});

test('settings saved before the clerk list existed still work', async t => {
  const o = office(t); await o.clerks(['other']);
  o.run("UPDATE org_settings SET body=json_remove(body,'$.letterClerks')");
  await o.receive('desk'); assert.equal((await o.book('other')).length, 0);
  assert.deepEqual((await o.call('boss')).orgSettings.settings.letterClerks, []);
  await o.call('boss', { action: 'member_retire', userId: 'other', expectedRole: 'staff' });
  await o.clerks(['desk']); assert.deepEqual((await o.call('boss')).orgSettings.settings.letterClerks, ['desk']);
});

test('the receiver is read from the first table of the letter', () => {
  const body = x => 'DWDOC1:<table><tbody><tr><th>수신</th><td>' + x + '</td></tr></tbody></table>';
  assert.equal(letterReceiver(body('가&amp;나<br>다')), '가&나 다');
  for (const x of ['', null, 'DWDOC1:<p>수신</p>', body('<strong>x</strong>')]) assert.equal(letterReceiver(x), '');
});

test('documents I decided are listed for me only', async t => {
  const o = office(t), ids = [await o.letter('하나'), await o.letter('둘'), await o.letter('셋')];
  await o.approve('lead', ids[0]); await o.call('lead', { action: 'reject', id: ids[1], version: 1, note: '다시' });
  const list = async who => (await o.call(who, { action: 'document_search', scope: 'decided' })).rows;
  assert.deepEqual((await list('lead')).map(x => x.title).sort(), ['둘', '하나']);
  assert.equal((await list('worker')).length, 0);
});
