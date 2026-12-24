import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memberLifecycleAction } from '../lib/member-lifecycle.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

test('retiring and restoring members: guards, audit, idempotence and isolation', async () => {
  const sqlite = openDatabase(':memory:');
  try {
    const db = officeAdapter(sqlite);
    const at = '2026-01-01T00:00:00.000Z';
    const q = (sql, ...args) => db.prepare(sql).bind(...args);
    const one = async (sql, ...args) => q(sql, ...args).first();
    const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
    const required = (x, n, label) => {
      if (typeof x !== 'string' || !x.trim() || x.trim().length > n) fail(400, label + '을(를) 확인해 주세요.');
      return x.trim();
    };
    const result = (data, status = 200) => Response.json(data, { status });
    for (const org of ['org', 'other']) q('INSERT INTO organizations VALUES(?,?,?)', org, org, at).run();
    const add = (org, id, role) => q('INSERT INTO members VALUES(?,?,?,?,?)', org, id, id + '@example.org', id, role).run();
    for (const [id, role] of [['boss', 'admin'], ['boss2', 'admin'], ['mgr', 'manager'], ['fin', 'finance'], ['worker', 'staff']]) add('org', id, role);
    add('other', 'outsider', 'staff');
    add('other', 'worker', 'staff');
    const run = async (b, actor = 'boss') => {
      const m = await one('SELECT * FROM members WHERE org_id=? AND user_id=?', 'org', actor);
      return memberLifecycleAction(b, { q, one, db, org: 'org', m, user: { id: actor }, fail, required, result,
        now: () => at, uuid: () => crypto.randomUUID() });
    };
    const retire = (userId, expectedRole, actor) => run({ action: 'member_retire', userId, expectedRole }, actor);
    const restore = (userId, role, actor) => run({ action: 'member_restore', userId, role }, actor);
    const rejects = (promise, status) => assert.rejects(promise, error => error.status === status);
    const role = (id, org = 'org') => sqlite.prepare('SELECT role FROM members WHERE org_id=? AND user_id=?').get(org, id).role;
    const audits = () => sqlite.prepare('SELECT action,detail FROM audit ORDER BY rowid').all().map(x => ({ ...x }));

    assert.equal(await run({ action: 'something_else' }), null);
    await rejects(retire('worker', 'staff', 'mgr'), 403);
    await rejects(restore('worker', 'staff', 'mgr'), 403);
    await rejects(retire('boss', 'admin'), 400);
    await rejects(retire('boss2', 'admin'), 403);
    await rejects(retire('outsider', 'staff'), 404);
    await rejects(retire('worker', 'manager'), 409);
    await rejects(retire(undefined, 'staff'), 400);

    // Remaining approver on a pending document; already-passed steps do not block.
    q("INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at) VALUES('d','org','worker','t','일반 기안','b','pending',?,0,1,?,?)",
      JSON.stringify(['mgr', 'fin']), at, at).run();
    await rejects(retire('mgr', 'manager'), 409);
    await rejects(retire('fin', 'finance'), 409);
    sqlite.exec("UPDATE documents SET step=1 WHERE id='d'");
    q("INSERT INTO approval_templates(org_id,id,name,kind,title,body,approvers) VALUES('org','t','양식','일반 기안','제목','본문',?)", JSON.stringify(['mgr'])).run();
    await rejects(retire('mgr', 'manager'), 409);
    sqlite.exec('DELETE FROM approval_templates');
    assert.deepEqual(audits(), []);

    q("INSERT INTO projects VALUES('p','org',2026,'S1','사업','mgr')").run();
    assert.deepEqual(await (await retire('mgr', 'manager')).json(), { ok: true, ownedProjects: 1 });
    assert.equal(role('mgr'), 'retired');
    await rejects(retire('mgr', 'manager'), 409);
    await rejects(retire('mgr', 'retired'), 409);
    assert.deepEqual(audits(), [{ action: '직원 퇴직 처리', detail: 'mgr · 이전 역할 결재 관리자' }]);

    await retire('worker', 'staff');
    assert.equal(role('worker', 'other'), 'staff');

    await rejects(restore('mgr', 'admin'), 400);
    await rejects(restore('mgr', 'constructor'), 400);
    await rejects(restore('outsider', 'staff'), 404);
    await restore('mgr', 'staff');
    assert.equal(role('mgr'), 'staff');
    await rejects(restore('mgr', 'manager'), 409);
    assert.equal(role('mgr'), 'staff');
    assert.equal(audits().filter(x => x.action === '직원 복직 처리').length, 1);
  } finally {
    sqlite.close();
  }
});
