import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processOffice } from '../lib/office.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const org = 'org', at = '2026-12-24T00:00:00.000Z';
function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...args) => sqlite.prepare(sql).run(...args), get = (sql, ...args) => sqlite.prepare(sql).get(...args);
  run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', org, org, at);
  for (const [id, role] of [['boss', 'admin'], ['money', 'finance'], ['lead', 'manager'], ['worker', 'staff'], ['other', 'staff']]) run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', org, id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite);
  const request = async (who, init) => { const r = await processOffice(new Request('https://t.local/api/office?org=org', init), db, { id: who, email: who + '@example.org', name: who }); return [r.status, await r.json()]; };
  const call = async (who, b, status) => { const [got, body] = await request(who, { method: 'POST', headers: { origin: 'https://t.local', 'content-type': 'application/json' }, body: JSON.stringify(b) }); if (status ? got !== status : got >= 300) assert.fail(JSON.stringify([b.action, got, body])); return body; };
  const view = async who => (await request(who, {}))[1], doc = async (who, id) => (await call(who, { action: 'document_detail', id })).document;
  return { run, get, call, view, doc };
}
const write = { action: 'create_doc', kind: '일반 기안', title: '제목', body: '본문' }, line = ['money', 'lead', 'boss'];

test('a cooperator confirms in turn, cannot be last and cannot finish the document alone', async t => {
  const o = office(t), marks = () => o.get('SELECT count(*) n FROM document_cooperators').n;
  for (const cooperators of [['boss'], ['worker'], ['money', 'money'], 'money', [1]]) await o.call('worker', { ...write, approvers: line, cooperators }, 400);
  await o.call('worker', { action: 'line_delete', id: 'x', cooperators: [] }, 400);
  assert.equal(marks(), 0);
  const { id } = await o.call('worker', { ...write, approvers: line, cooperators: ['money'] });
  assert.deepEqual((await o.doc('worker', id)).cooperators, ['money']);
  await o.call('lead', { action: 'approve', id, version: 1 }, 403);
  o.run("INSERT INTO org_settings(org_id,body,version,updated_at,updated_by) VALUES('org',?,1,?,'boss')", JSON.stringify({ finalApprovers: ['money', 'lead'] }), at);
  assert.match((await o.call('money', { action: 'approve', id, version: 1, final: true }, 400)).error, /협조 자리/);
  await o.call('money', { action: 'approve', id, version: 1 });
  assert.equal((await o.call('lead', { action: 'approve', id, version: 2, final: true })).status, 'approved');
  assert.deepEqual((await o.view('worker')).documents[0].cooperators, ['money']);
});

test('drafts keep the cooperators until they leave the line', async t => {
  const o = office(t), draft = { action: 'create_draft', kind: '일반 기안', title: '제목', body: '본문', approvers: line, cooperators: ['lead', 'money'] };
  const made = await o.call('worker', draft); assert.deepEqual(made.draft.cooperators, ['lead', 'money']);
  let r = await o.call('worker', { action: 'update_draft', id: made.id, version: 1, title: '새 제목' });
  assert.deepEqual([r.draft.cooperators, (await o.view('worker')).drafts[0].cooperators], [['lead', 'money'], ['lead', 'money']]);
  // 협조를 말하지 않고 결재선만 줄이면 마지막이 된 사람은 결재자로 올라간다.
  r = await o.call('worker', { action: 'update_draft', id: made.id, version: 2, approvers: ['money', 'lead'] });
  await o.call('other', { ...draft, action: 'update_draft', id: made.id, version: 3 }, 404);
  await o.call('worker', { ...draft, action: 'update_draft', id: made.id, version: 1, cooperators: [] }, 409);
  await o.call('worker', { action: 'submit_draft', id: made.id, version: 3 });
  assert.deepEqual((await o.doc('worker', made.id)).cooperators, ['money']);
  const gone = await o.call('worker', draft); await o.call('worker', { action: 'delete_draft', id: gone.id, version: 1 });
  assert.equal(o.get('SELECT count(*) n FROM document_cooperators WHERE doc_id=?', gone.id).n, 0);
});

test('work forms carry cooperators too', async t => {
  const o = office(t), year = new Date(Date.now() + 32400000).getUTCFullYear();
  o.run("INSERT INTO projects VALUES('P','org',?,'P','P','boss')", year); o.run("INSERT INTO budget_lines VALUES('L','org','P','급식비','보조금',9000,9000,1)");
  o.run("INSERT INTO member_hires(org_id,user_id,hire_date) VALUES('org','worker','2020-01-02')");
  for (const b of [{ action: 'expense_submit', lineId: 'L', amount: 100, expenseDate: year + '-06-01', title: '구입', reason: '필요' }, { action: 'certificate_submit', kind: '재직증명서', duty: '', purpose: '제출', submitTo: '' }]) {
    const { id } = await o.call('worker', { ...b, approvers: line, cooperators: ['lead'] });
    assert.deepEqual((await o.doc('worker', id)).cooperators, ['lead'], b.action);
  }
});

test('each employee keeps up to ten approval lines of their own', async t => {
  const o = office(t), save = (b, status, who = 'worker') => o.call(who, { action: 'line_save', name: '지출', approvers: line, cooperators: ['lead'], ...b }, status);
  await save({ approvers: ['other'], cooperators: [] }, 400); await save({ cooperators: ['boss'] }, 400); await save({ name: '' }, 400);
  const first = await save({}); await save({ cooperators: [] });
  assert.deepEqual((await o.view('worker')).approvalLines, [{ id: first.id, name: '지출', approvers: line, cooperators: [] }]);
  assert.deepEqual((await o.view('boss')).approvalLines, []);
  for (let i = 0; i < 9; i++) await save({ name: '선' + i });
  await save({ name: '하나 더' }, 400); await save({ approvers: ['boss'], cooperators: [] });
  await o.call('boss', { action: 'line_delete', id: first.id }, 404); await o.call('worker', { action: 'line_delete', id: first.id });
  assert.equal((await o.view('worker')).approvalLines.length, 9);
});
