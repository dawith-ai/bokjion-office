import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processOffice } from '../lib/office.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const org = 'org', time = '2026-01-01T00:00:00.000Z';
const day = n => new Date(Date.now() + 32400000 + n * 86400000).toISOString().slice(0, 10);

function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...args) => sqlite.prepare(sql).run(...args), get = (sql, ...args) => sqlite.prepare(sql).get(...args);
  for (const o of [org, 'other']) run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', o, o, time);
  const join = (o, id, role) => run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', o, id, id + '@example.org', id, role);
  for (const [id, role] of Object.entries({ admin: 'admin', head: 'manager', chief: 'manager', money: 'finance', worker: 'staff' })) join(org, id, role);
  join('other', 'chief', 'manager'); join('other', 'head', 'manager');
  const db = officeAdapter(sqlite), transact = db.batch; let before;
  db.batch = list => { const f = before; before = null; f?.(); return transact(list); };
  const send = async (actor, init, query = '', o = org) => processOffice(new Request('https://t.local/api/office?org=' + o + query, init), db, { id: actor, email: actor + '@example.org', name: actor });
  const service = async (actor, b, expected = 200, o = org) => {
    const r = await send(actor, { method: 'POST', headers: { origin: 'https://t.local', 'content-type': 'application/json' }, body: JSON.stringify(b) }, '', o), body = await r.json();
    assert.equal(r.status, expected, JSON.stringify(body)); return body;
  };
  return { service, run, get, race: f => { before = f; }, read: async (actor, o) => (await send(actor, {}, '', o)).json(),
    files: async (actor, id) => (await send(actor, {}, '&attachment=list&document=' + id)).status,
    write: async (author, approvers) => (await service(author, { action: 'create_doc', kind: '일반 기안', title: '제목', body: '본문', approvers }, 201)).id,
    set: (actor, extra = {}, status = 201) => service(actor, { action: 'delegation_set', toUserId: 'chief', startDate: day(0), endDate: day(1), reason: '출장', ...extra }, status) };
}

test('a deputy approves in the absent approver’s place and stays able to read it', async t => {
  const o = office(t), id = await o.write('worker', ['head', 'money']);
  await o.service('chief', { action: 'document_detail', id }, 404);
  await o.service('chief', { action: 'approve', id, version: 1 }, 403);
  await o.set('head');
  const seen = await o.read('chief');
  assert.equal(seen.documentCounts.pending, 1);
  assert.equal(seen.documents[0].acting, 1);
  assert.equal((await o.service('chief', { action: 'document_search', scope: 'pending' })).rows.length, 1);
  assert.equal(await o.files('chief', id), 200);
  await o.service('chief', { action: 'approve', id, version: 1, note: '확인' });
  const row = o.get('SELECT status,step,approvers FROM documents WHERE id=?', id);
  assert.deepEqual([row.status, row.step, row.approvers], ['pending', 1, '["head","money"]']);
  assert.equal(o.get("SELECT actor_id FROM audit WHERE document_id=? AND action='대결 승인'", id).actor_id, 'chief');
  await o.service('chief', { action: 'approve', id, version: 2 }, 403);
  o.run("UPDATE approval_delegations SET start_date='2020-01-01',end_date='2020-01-02'");
  await o.service('chief', { action: 'document_detail', id });
  assert.equal(await o.files('chief', id), 200);
  await o.service('money', { action: 'approve', id, version: 2 });
  assert.equal(o.get('SELECT status FROM documents WHERE id=?', id).status, 'approved');
});

test('the absent approver may still decide, and a deputy may reject with a reason', async t => {
  const o = office(t); await o.set('head');
  await o.service('head', { action: 'approve', id: await o.write('worker', ['head']), version: 1 });
  const id = await o.write('worker', ['head']);
  await o.service('chief', { action: 'reject', id, version: 1 }, 400);
  await o.service('chief', { action: 'reject', id, version: 1, note: '근거 부족' });
  assert.equal(o.get("SELECT detail FROM audit WHERE action='대결 반려'").detail, '근거 부족');
});

test('deputies cannot decide their own documents, outside the period, or for a deputy of a deputy', async t => {
  const o = office(t); await o.set('head');
  const own = await o.write('chief', ['head']);
  await o.service('chief', { action: 'approve', id: own, version: 1 }, 403);
  assert.equal((await o.read('chief')).documentCounts.pending, 0);
  // 화면을 거치지 않고 기록이 겹쳐 들어가도 한 단계만 대신한다.
  o.run("INSERT INTO approval_delegations VALUES('x','org','chief','money',?,?,'r','admin',?,NULL)", day(0), day(1), time);
  const id = await o.write('worker', ['head']);
  await o.service('money', { action: 'approve', id, version: 1 }, 403);
  for (const [a, b] of [[1, 3], [-3, -1]]) {
    o.run("UPDATE approval_delegations SET start_date=?,end_date=? WHERE to_user='chief'", day(a), day(b));
    await o.service('chief', { action: 'approve', id, version: 1 }, 403);
  }
});

const grant = (o, ...ids) => o.service('admin', { action: 'org_settings_save', section: 'finalApprovers', version: o.get("SELECT version FROM org_settings WHERE org_id='org'")?.version ?? 0, value: ids });

test('someone else in the same line stands in only with the right to finalise', async t => {
  const o = office(t), id = await o.write('worker', ['chief', 'head']); await o.set('head');
  await o.service('chief', { action: 'approve', id, version: 1 });
  await o.service('chief', { action: 'approve', id, version: 2 }, 403);
  assert.equal((await o.read('chief')).documentCounts.pending, 0);
  await grant(o, 'chief');
  assert.equal((await o.read('chief')).documentCounts.pending, 1);
  await o.service('chief', { action: 'approve', id, version: 2 });
  const { document } = await o.service('worker', { action: 'document_detail', id });
  assert.equal(document.status, 'approved');
  assert.deepEqual(document.history.slice(1).map(h => [h.action, h.actor_id]), [['결재 승인', 'chief'], ['대결 승인', 'chief']]);
});

test('one deputy cannot sign for two absent approvers without the right', async t => {
  const o = office(t), id = await o.write('worker', ['head', 'money']);
  await o.set('head'); await o.set('money');
  await o.service('chief', { action: 'approve', id, version: 1 });
  await o.service('chief', { action: 'approve', id, version: 2 }, 403);
  assert.equal((await o.read('chief')).documentCounts.pending, 0);
  await grant(o, 'chief');
  await o.service('chief', { action: 'approve', id, version: 2 });
});

test('an approver with the right finalises at their own turn and the rest is skipped', async t => {
  const o = office(t), id = await o.write('worker', ['chief', 'money', 'head']);
  const final = (who, status, version = 1, extra = {}) => o.service(who, { action: 'approve', id, version, final: true, ...extra }, status);
  await final('chief', 403);
  await o.service('head', { action: 'org_settings_save', section: 'finalApprovers', version: 0, value: ['head'] }, 403);
  await grant(o, 'chief', 'head');
  await final('head', 403);
  await final('money', 403);
  await final('worker', 403);
  o.race(() => o.run("UPDATE org_settings SET body=json_set(body,'$.finalApprovers',json('[]'))"));
  await final('chief', 409);
  o.run("UPDATE org_settings SET body=json_set(body,'$.finalApprovers',json('[\"chief\",\"head\"]'))");
  await final('chief', 409, 9);
  await final('chief', 400, 1, { final: 'true' });
  await final('chief', 200, 1, { note: '전결합니다' });
  const row = o.get('SELECT status,step,approvers FROM documents WHERE id=?', id);
  assert.deepEqual([row.status, row.step, row.approvers], ['approved', 3, '["chief","money","head"]']);
  assert.deepEqual({ ...o.get("SELECT actor_id,detail FROM audit WHERE document_id=? AND action LIKE '%승인'", id) }, { actor_id: 'chief', detail: '전결합니다' });
  await o.service('money', { action: 'approve', id, version: 2 }, 403);
  // 마지막 결재자는 전결이 아니라 승인이다.
  const last = await o.write('worker', ['head']);
  await o.service('head', { action: 'approve', id: last, version: 1, final: true }, 400);
});

test('a deputy cannot finalise in someone else’s place, and losing the role removes the right', async t => {
  const o = office(t), id = await o.write('worker', ['head', 'money']);
  await o.set('head'); await grant(o, 'chief', 'head');
  await o.service('chief', { action: 'approve', id, version: 1, final: true }, 403);
  await o.service('admin', { action: 'org_settings_save', section: 'finalApprovers', version: 1, value: ['worker'] }, 400);
  await o.service('admin', { action: 'org_settings_save', section: 'finalApprovers', version: 1, value: ['chief', 'chief'] }, 400);
  await o.service('admin', { action: 'member_retire', userId: 'chief', expectedRole: 'manager' });
  const body = JSON.parse(o.get('SELECT body FROM org_settings').body);
  assert.deepEqual([body.finalApprovers, body.approval], [['head'], { headUserId: '', selfFinal: false, defaultChain: [] }]);
  assert.deepEqual((await o.read('head')).orgSettings.settings.finalApprovers, ['head']);
});

test('settings saved before this version keep working', async t => {
  const o = office(t); await grant(o, 'chief');
  o.run("UPDATE org_settings SET body=json_set(json_remove(body,'$.finalApprovers'),'$.color','#1f4b7a')");
  const { settings } = (await o.read('chief')).orgSettings;
  assert.deepEqual([settings.color, settings.finalApprovers], ['#1f4b7a', []]);
});

test('cancelling or losing the role ends the right at once, also mid-request', async t => {
  const o = office(t), id = await o.write('worker', ['head']); await o.set('head');
  o.race(() => o.run("UPDATE approval_delegations SET cancelled_at=?", time));
  await o.service('chief', { action: 'approve', id, version: 1 }, 409);
  await o.set('head');
  const { delegations } = await o.read('head');
  await o.service('chief', { action: 'delegation_cancel', id: delegations[0].id }, 404);
  o.run("UPDATE members SET role='staff' WHERE org_id='org' AND user_id='chief'");
  await o.service('chief', { action: 'approve', id, version: 1 }, 403);
  o.run("UPDATE members SET role='manager' WHERE org_id='org' AND user_id='chief'");
  await o.service('head', { action: 'delegation_cancel', id: delegations[0].id });
  await o.service('head', { action: 'delegation_cancel', id: delegations[0].id }, 409);
  await o.service('chief', { action: 'approve', id, version: 1 }, 403);
});

test('who may set a deputy, and what is refused', async t => {
  const o = office(t);
  await o.set('worker', {}, 400);
  await o.set('head', { fromUserId: 'money' }, 403);
  await o.set('head', { toUserId: 'head' }, 400);
  await o.set('head', { toUserId: 'worker' }, 400);
  await o.set('head', { startDate: day(2), endDate: day(1) }, 400);
  await o.set('head', { startDate: day(-3), endDate: day(-1) }, 400);
  await o.set('head', { endDate: '2026-02-31' }, 400);
  await o.set('head', { endDate: day(500) }, 400);
  await o.set('head', { reason: '가\n나' }, 400);
  await o.set('admin', { fromUserId: 'head' });
  await o.set('head', { toUserId: 'money' }, 409);
  await o.set('money', { toUserId: 'head' }, 409);
  await o.set('chief', { toUserId: 'money' }, 409);
  await o.set('head', { startDate: day(2), endDate: day(3) });
  assert.equal((await o.read('worker')).delegations.length, 0);
  assert.equal((await o.read('admin')).delegations.length, 2);
  const elsewhere = await o.read('chief', 'other');
  assert.equal(elsewhere.delegations.length, 0);
});

test('losing the approver role ends a delegation for good', async t => {
  const o = office(t); await o.set('head');
  await o.service('admin', { action: 'member_retire', userId: 'chief', expectedRole: 'manager' });
  await o.service('admin', { action: 'member_restore', userId: 'chief', role: 'manager' });
  const id = await o.write('worker', ['head']);
  await o.service('chief', { action: 'approve', id, version: 1 }, 403);
  assert.ok(o.get('SELECT cancelled_at FROM approval_delegations').cancelled_at);
  assert.match(o.get("SELECT detail FROM audit WHERE action='대결자 지정 취소'").detail, /^chief · /);
});

test('shift workers are staff of this institution and get no weekday forecast on requests', async t => {
  const o = office(t), save = (value, status, version = 0) => o.service('admin', { action: 'org_settings_save', section: 'shiftWorkers', version, value }, status);
  await save(['nobody'], 400);
  await save(['worker'], 200);
  const ask = { action: 'hr_submit', type: 'overtime', workDate: day(1), start: '18:00', end: '20:00', breakMinutes: 0, reason: '행사', approvers: ['head'] };
  const body = async who => { const { id } = await o.service(who, ask, 201); return o.get('SELECT body FROM documents WHERE id=?', id).body; };
  assert.doesNotMatch(await body('worker'), /그 주 예상 근무/);
  assert.match(await body('money'), /그 주 예상 근무 \d+분/);
  const rows = (await o.read('admin')).modules.hrAdvanced.week.rows;
  assert.deepEqual([rows.find(r => r.user_id === 'worker').shift, rows.find(r => r.user_id === 'money').shift], [true, false]);
});
