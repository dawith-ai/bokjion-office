import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processOffice } from '../lib/office.mjs';
import { normalizeSettings } from '../lib/org-settings.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const org = 'org', origin = 'https://t.local';
const jpg = new Uint8Array([255, 216, 255, 224, 1, 2, 3]);
function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...args) => sqlite.prepare(sql).run(...args), all = (sql, ...args) => sqlite.prepare(sql).all(...args).map(x => ({ ...x }));
  run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', org, org, '2020-01-01T00:00:00.000Z');
  for (const [id, role] of [['boss', 'admin'], ['lead', 'manager'], ['chief', 'manager'], ['stand', 'manager'], ['money', 'finance'], ['worker', 'staff'], ['other', 'staff']])
    run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', org, id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite), send = (who, url, options) => processOffice(new Request(url, options), db, { id: who, email: who + '@example.org', name: who });
  const call = async (who, b, status = 200) => {
    const r = await send(who, origin + '/api/office?org=' + org, b ? { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(b) } : {});
    const body = await r.json(); assert.equal(r.status, status, JSON.stringify([who, b, body])); return body;
  };
  const file = async (who, attachment, document, { status, name = '영수증.jpg', id, bytes = jpg } = {}) => {
    const q = new URLSearchParams({ org, attachment, document }); if (id) q.set('id', id);
    if (attachment === 'upload') q.set('filename', name);
    const write = attachment === 'upload' ? { method: 'POST', headers: { origin, 'content-type': 'application/octet-stream' }, body: bytes } : attachment === 'delete' ? { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' } : {};
    const r = await send(who, origin + '/api/office?' + q, write);
    assert.equal(r.status, status ?? (attachment === 'upload' ? 201 : 200), who + ' ' + attachment + ' ' + document);
    return attachment === 'download' ? new Uint8Array(await r.arrayBuffer()) : r.json();
  };
  let version = 0;
  const set = (section, value) => call('boss', { action: 'org_settings_save', section, value, version: version++ });
  const approve = (who, id, v = 1) => call(who, { action: 'approve', id, version: v, note: '' });
  const balance = async (who, year) => (await call(who)).modules.hrAdvanced.balances.find(x => x.year === year);
  return { run, all, call, file, set, approve, balance };
}
const leave = b => ({ action: 'hr_submit', type: 'leave', reason: '사유', approvers: ['boss'], ...b });
const types = [{ id: 'sick', name: '병가', pay: 'paid', limitDays: 3, note: '' }, { id: 'baby', name: '출산전후휴가', pay: 'paid', limitDays: 0, note: '' }];
const key = c => 'staged-' + c.repeat(32);

test('leave types do not use annual leave, keep their own yearly limit and stay readable', async t => {
  const o = office(t);
  await o.set('leaveTypes', types);
  // 연차를 부여하지 않은 직원도 병가를 쓸 수 있다
  const { id } = await o.call('worker', leave({ leaveType: 'sick', workDate: '2027-03-08', endDate: '2027-03-09' }), 201);
  const doc = (await o.call('boss', { action: 'document_detail', id })).document;
  assert.match(doc.body, /^병가 신청 \(한국 시간\)\n.*\n휴게 120분 \/ 병가 960분\n쉬는 근무일 2일: 3월 8일, 3월 9일\n사유$/);
  assert.equal(doc.title.includes('병가'), false, '목록 제목에는 종류를 적지 않는다');
  await o.approve('boss', id);
  assert.equal(await o.balance('worker', 2027), undefined);
  const half = { leaveType: 'sick', start: '09:00', end: '13:00', breakMinutes: 0 };
  await o.call('worker', leave({ ...half, workDate: '2027-03-10' }), 201);
  assert.match((await o.call('worker', leave({ leaveType: 'sick', workDate: '2027-03-11', endDate: '2027-03-12' }), 409)).error, /병가 한도\(1년 3일\)/);
  await o.call('worker', leave({ ...half, workDate: '2027-03-11' }), 201);
  await o.call('worker', leave({ ...half, workDate: '2027-03-12' }), 409);
  await o.call('worker', leave({ ...half, workDate: '2028-03-10' }), 201);
  await o.call('worker', leave({ leaveType: 'gone', workDate: '2027-04-01', start: '09:00', end: '18:00', breakMinutes: 60 }), 400);
  // 연차 없이 연차를 고르면 여전히 막힌다
  await o.call('worker', leave({ workDate: '2027-04-01', start: '09:00', end: '18:00', breakMinutes: 60 }), 409);
  // 이름을 지웠다가 다시 만들어도 쓴 날은 이어서 센다
  await o.set('leaveTypes', [{ ...types[0], id: 'new' }]);
  await o.call('worker', leave({ ...half, leaveType: 'new', workDate: '2027-03-12' }), 409);
  const month = (await o.call('boss', { action: 'hr_month_summary', month: '2027-03' })).rows.find(x => x.user_id === 'worker');
  assert.deepEqual([month.leave_approved_minutes, month.other_leave_minutes, month.leave_pending_minutes], [960, 960, 480]);
  const row = (await o.call('worker')).modules.hr.find(x => x.work_date === '2027-03-08');
  assert.deepEqual([row.leave_type, row.leave_name, row.leave_pay], ['sick', '병가', 'paid']);
});

test('long leave may cross years and each year is counted on its own', async t => {
  const o = office(t);
  await o.set('leaveTypes', [...types, { id: 'long', name: '무급휴직', pay: 'unpaid', limitDays: 5, note: '' }]);
  await o.call('worker', leave({ leaveType: 'baby', workDate: '2027-01-04', endDate: '2027-04-04' }), 201);
  assert.match(o.all('SELECT body FROM documents')[0].body, /쉬는 근무일 65일: 1월 4일부터 4월 2일까지/);
  await o.call('other', leave({ leaveType: 'long', workDate: '2027-12-27', endDate: '2028-01-07' }), 201);
  await o.call('other', leave({ leaveType: 'long', workDate: '2028-02-01', endDate: '2028-02-02' }), 409);
  await o.call('other', leave({ leaveType: 'baby', workDate: '2028-03-01', endDate: '2028-08-01' }), 400);
});

test('shift workers count a long shift as one day and may leave past the last roster', async t => {
  const o = office(t);
  await o.set('leaveTypes', types);
  await o.set('shifts', [{ id: 'long', name: '주간', start: '08:00', end: '20:00', breakMinutes: 60 }]);
  await o.set('shiftWorkers', ['worker']);
  for (const d of [1, 2, 3, 4]) o.run('INSERT INTO work_rosters VALUES(?,?,?,?)', org, 'worker', '2027-03-0' + d, 'long');
  // 11시간 근무조도 사흘 한도로 사흘을 쉰다
  await o.call('worker', leave({ leaveType: 'sick', workDate: '2027-03-01', endDate: '2027-03-03' }), 201);
  await o.call('worker', leave({ leaveType: 'sick', workDate: '2027-03-04', endDate: '2027-03-05' }), 409);
  // 근무표가 있는 달의 비번은 휴가가 아니다
  await o.call('worker', leave({ leaveType: 'baby', workDate: '2027-03-29', endDate: '2027-03-31' }), 400);
  // 근무표가 있는 3월은 근무표대로, 아직 없는 4월은 기관 근무일로 센다
  const span = await o.call('worker', { action: 'leave_days', leaveType: 'baby', workDate: '2027-03-04', endDate: '2027-04-04' });
  assert.deepEqual([span.days.length, span.days.slice(0, 2), span.guessed], [3, ['2027-03-04', '2027-04-01'], true]);
  await o.call('worker', { action: 'leave_days', workDate: '2027-04-01', endDate: '2027-04-04' }, 400);
});

test('an approved leave is undone day by day through its own approval', async t => {
  const o = office(t), day = d => o.all('SELECT id FROM hr_requests WHERE work_date=?', d)[0].id;
  await o.call('boss', { action: 'hr_allocate', userId: 'worker', year: 2027, minutes: 3 * 480, version: 0, reason: '부여' });
  const { id } = await o.call('worker', leave({ workDate: '2027-03-08', endDate: '2027-03-10' }), 201);
  const cancel = (days, who = 'worker') => [who, { action: 'leave_cancel', docId: id, requestIds: days.map(day), reason: '일정 변경', approvers: ['boss'] }];
  await o.call(...cancel(['2027-03-10']), 409); // 아직 결재 중
  await o.approve('boss', id);
  await o.call(...cancel(['2027-03-10'], 'other'), 404);
  await o.call('worker', { ...cancel([])[1] }, 400);
  await o.call('worker', { ...cancel([])[1], requestIds: ['x'] }, 409);
  const first = await o.call(...cancel(['2027-03-09', '2027-03-10']), 201);
  assert.match(o.all('SELECT body FROM documents WHERE id=?', first.id)[0].body, /^휴가 취소 신청 \(한국 시간\)\n원래 신청: 휴가 신청 2027-03-08 ~ 2027-03-10 \(\d{4}-\d{6}\)\n돌려받는 연차 960분\n취소하는 날 2일: 3월 9일, 3월 10일\n일정 변경$/);
  await o.call(...cancel(['2027-03-10']), 409);
  assert.equal((await o.balance('worker', 2027)).remaining, 0, '결재가 끝나기 전에는 돌아오지 않는다');
  await o.call('boss', { action: 'reject', id: first.id, version: 1, note: '그대로 쉬세요' });
  const again = await o.call(...cancel(['2027-03-09', '2027-03-10']), 201);
  await o.approve('boss', again.id);
  assert.deepEqual((({ approved, remaining }) => [approved, remaining])(await o.balance('worker', 2027)), [480, 960]);
  const cal = await o.call('boss', { action: 'calendar_read', from: '2027-03-01', to: '2027-03-31' });
  assert.deepEqual(cal.leaves.map(x => x.start), ['2027-03-08T09:00']);
  const rows = (await o.call('worker')).modules.hr.filter(x => x.doc_id === id).map(x => [x.work_date, x.cancel_status]).sort();
  assert.deepEqual(rows, [['2027-03-08', null], ['2027-03-09', 'approved'], ['2027-03-10', 'approved']]);
  // 되돌린 날은 다시 신청할 수 있고, 남은 날은 겹친다
  await o.call('worker', leave({ workDate: '2027-03-08', endDate: '2027-03-09' }), 409);
  await o.call('worker', leave({ workDate: '2027-03-09', endDate: '2027-03-10' }), 201);
});

test('a waiting cancellation blocks the month close and a closed month blocks cancelling', async t => {
  const o = office(t), past = new Date(Date.now() + 32400000); past.setUTCDate(1); past.setUTCDate(0);
  while ([0, 6].includes(past.getUTCDay())) past.setUTCDate(past.getUTCDate() - 1);
  const day = past.toISOString().slice(0, 10), month = day.slice(0, 7);
  const { id } = await o.call('worker', leave({ leaveType: 'sick', workDate: day, start: '09:00', end: '18:00', breakMinutes: 60 }), 201);
  await o.approve('boss', id);
  const request = o.all('SELECT id FROM hr_requests')[0].id, ask = { action: 'leave_cancel', docId: id, requestIds: [request], reason: '출근함', approvers: ['boss'] };
  const wait = await o.call('worker', ask, 201), close = { action: 'hr_month_close', month, version: 0, reason: '마감' };
  assert.equal((await o.call('boss', { action: 'hr_month_summary', month })).rows.find(x => x.user_id === 'worker').review_required, true);
  await o.call('boss', close, 409);
  await o.call('boss', { action: 'reject', id: wait.id, version: 1, note: '확인' });
  await o.call('boss', close);
  assert.match((await o.call('worker', ask, 409)).error, /마감된/);
  assert.equal(o.all('SELECT count(*) n FROM leave_cancellations')[0].n, 1);
});

test('receipts travel with the request, stay private before it and only grow after approval', async t => {
  const o = office(t);
  const { id: project } = await o.call('boss', { action: 'project_create', year: 2027, code: 'A', name: '사업', owner: 'worker' }, 201);
  const { id: line } = await o.call('money', { action: 'budget_create', projectId: project, account: '급식비', fund: '보조금', amount: 100000 }, 201);
  const buy = (over = {}) => ({ action: 'expense_submit', lineId: line, amount: 1000, expenseDate: '2027-03-02', title: '쌀', reason: '급식', approvers: ['lead'], ...over });
  const a = key('a');
  await o.file('worker', 'upload', a);
  const extra = (await o.file('worker', 'upload', a, { name: '견적서.jpg' })).attachment;
  assert.equal((await o.file('boss', 'list', a)).attachments.length, 0, '다른 사람은 같은 이름의 자리를 보지 못한다');
  await o.call('worker', buy({ files: { stage: a, count: 1 } }), 409);
  await o.call('worker', buy({ files: { stage: 'x', count: 1 } }), 400);
  await o.call('worker', buy({ files: { stage: 'staged:boss:' + a, count: 1 } }), 400);
  await o.call('boss', { action: 'org_stamp', files: { stage: a, count: 1 } }, 400);
  await o.file('worker', 'delete', a, { id: extra.id });
  // 문서가 만들어지지 않으면 파일은 그대로 남아 다시 낼 수 있다
  await o.call('worker', buy({ amount: 999999, files: { stage: a, count: 1 } }), 409);
  const { id } = await o.call('worker', buy({ files: { stage: a, count: 1 } }), 201);
  assert.equal((await o.file('worker', 'list', a)).attachments.length, 0);
  const [receipt] = (await o.file('lead', 'list', id)).attachments;
  assert.deepEqual(await o.file('lead', 'download', id, { id: receipt.id }), jpg);
  for (const who of ['other', 'money']) await o.file(who, 'list', id, { status: 404 });
  await o.file('worker', 'upload', id, { status: 404 });
  await o.approve('lead', id);
  // 승인된 뒤에는 회계 담당도 보고, 더 붙일 수 있지만 지우지는 못한다
  assert.equal((await o.call('money', { action: 'document_detail', id })).document.id, id);
  for (const who of ['worker', 'money', 'boss']) await o.file(who, 'upload', id, { name: '이체확인증.jpg' });
  for (const who of ['lead', 'other']) await o.file(who, 'upload', id, { status: 404 });
  // 결재할 때 본 파일은 아무도 지우지 못한다. 나중에 잘못 붙인 것은 관리자만 지우고 기록이 남는다
  for (const who of ['worker', 'money', 'boss']) await o.file(who, 'delete', id, { id: receipt.id, status: 409 });
  const wrong = (await o.file('worker', 'upload', id, { name: '잘못.jpg' })).attachment.id;
  await o.file('worker', 'delete', id, { id: wrong, status: 409 }); await o.file('lead', 'delete', id, { id: wrong, status: 404 });
  await o.file('boss', 'delete', id, { id: wrong });
  assert.deepEqual(o.all("SELECT actor_id,document_id FROM audit WHERE action='증빙 삭제'"), [{ actor_id: 'boss', document_id: id }]);
  assert.equal((await o.file('money', 'list', id)).attachments.length, 4);
  assert.deepEqual(o.all("SELECT actor_id,detail FROM audit WHERE action='증빙 추가' AND detail<>'잘못.jpg' ORDER BY actor_id").map(x => Object.values(x).join(' ')), ['boss 이체확인증.jpg', 'money 이체확인증.jpg', 'worker 이체확인증.jpg']);
  const expense = (await o.call('money')).modules.expenses[0], b = key('b');
  await o.file('money', 'upload', b);
  const res = await o.call('money', { action: 'expense_resolve', expenseId: expense.id, party: '상회', approvers: ['chief'], files: { stage: b, count: 1 } }, 201);
  assert.equal((await o.file('boss', 'list', res.id)).attachments.length, 1);
  // 결의를 결재할 사람은 품의 결재선에 없었어도 품의서와 영수증을 본다
  assert.equal((await o.call('chief', { action: 'document_detail', id: res.id })).document.basis_doc, id);
  assert.equal((await o.call('chief', { action: 'document_detail', id })).document.id, id);
  assert.deepEqual(await o.file('chief', 'download', id, { id: receipt.id }), jpg);
  await o.file('chief', 'upload', id, { status: 404 });
  // 대결자도 같다. 결의를 회수하면 다시 닫힌다
  const today = new Date(Date.now() + 32400000).toISOString().slice(0, 10);
  await o.file('stand', 'list', id, { status: 404 });
  await o.call('chief', { action: 'delegation_set', toUserId: 'stand', startDate: today, endDate: today, reason: '출장' }, 201);
  assert.equal((await o.call('stand', { action: 'document_detail', id: res.id })).document.basis_doc, id);
  assert.equal((await o.file('stand', 'list', id)).attachments.length, 4);
  await o.call('money', { action: 'withdraw', id: res.id, version: 1 });
  for (const who of ['chief', 'stand']) { await o.file(who, 'list', id, { status: 404 }); await o.call(who, { action: 'document_detail', id }, 404); }
  // 회계 담당에게 열리는 것은 돈 문서뿐이다
  const note = await o.call('worker', leave({ leaveType: 'sick', workDate: '2027-05-03', start: '09:00', end: '18:00', breakMinutes: 60 }), 201);
  await o.approve('boss', note.id);
  await o.call('money', { action: 'document_detail', id: note.id }, 404);
  await o.file('money', 'upload', note.id, { status: 404 });
  await o.file('worker', 'upload', note.id, { name: '진단서.jpg' });
  assert.equal(o.all("SELECT detail FROM audit WHERE action='증빙 추가' AND document_id=?", note.id)[0].detail, '파일 1개');
});

test('files left behind are removed after a week and never enter the backup', async t => {
  const o = office(t);
  await o.file('worker', 'upload', key('c')); await o.file('other', 'upload', key('c'));
  o.run("UPDATE document_attachments SET created_at='2020-01-01T00:00:00.000Z'");
  assert.equal((await o.call('boss', { action: 'backup_export' })).attachmentManifest.length, 0);
  o.run("INSERT INTO document_attachments(id,org_id,doc_id,filename,size,mime,content,created_at) SELECT 'n'||value,org_id,'staged:lead:'||value,filename,size,mime,content,? FROM document_attachments,json_each(?) WHERE doc_id LIKE 'staged:other:%'", new Date(Date.now() - 3 * 86400000).toISOString(), JSON.stringify([...Array(40).keys()]));
  o.run("UPDATE document_attachments SET created_at=? WHERE doc_id LIKE 'staged:lead:%'", new Date().toISOString());
  await o.file('lead', 'upload', key('e'), { status: 409 });
  o.run("UPDATE document_attachments SET created_at=? WHERE doc_id LIKE 'staged:lead:%'", new Date(Date.now() - 2 * 86400000).toISOString());
  await o.file('lead', 'upload', key('e'));
  await o.file('worker', 'upload', key('d'));
  assert.deepEqual(o.all("SELECT doc_id FROM document_attachments WHERE doc_id NOT LIKE 'staged:lead:%' ORDER BY doc_id").map(x => x.doc_id), ['staged:worker:' + key('d')]);
  assert.equal(o.all('SELECT count(*) n FROM document_attachment_chunks')[0].n, 2);
});

test('settings check the types and older settings receive the defaults', async t => {
  const o = office(t), base = (await o.call('boss')).orgSettings.settings, bad = (value, words) => assert.throws(() => normalizeSettings({ ...base, leaveTypes: value }, (s, m) => { throw Error(m); }), words);
  assert.deepEqual(base.leaveTypes.map(x => x.name), ['병가', '경조휴가', '공가', '가족돌봄휴가', '보상휴가']);
  bad([types[0], { ...types[0], id: 'b', name: '병 가' }], /같은 이름/); bad([{ ...types[0], name: '연차' }], /연차는/);
  for (const x of [{ limitDays: -1 }, { limitDays: .3 }, { limitDays: '3' }, { pay: 'x' }, { name: '' }, { note: 'a\nb' }, { id: 'A' }]) bad([{ ...types[0], ...x }], /휴가 종류/);
  const { leaveTypes, ...old } = base; assert.ok(leaveTypes);
  o.run("INSERT INTO org_settings(org_id,body,version,updated_by,updated_at) VALUES(?,?,1,'boss','2026-01-01T00:00:00.000Z')", org, JSON.stringify(old));
  assert.equal((await o.call('boss')).orgSettings.settings.leaveTypes.length, 5);
});
