import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { openDatabase, officeAdapter } from '../selfhost/database.mjs';
import { processOffice } from '../lib/office.mjs';
import { sealAudit, auditChainAction } from '../lib/audit-chain.mjs';

function setup() {
  const sql = openDatabase(':memory:'), db = officeAdapter(sql);
  const q = (s, ...a) => db.prepare(s).bind(...a), all = async (s, ...a) => (await q(s, ...a).all()).results;
  const fail = (status, m) => { throw Object.assign(new Error(m), { status }); };
  const result = (d, s = 200) => Response.json(d, { status: s });
  const ctx = (org, role = 'admin') => ({ q, all, db, org, m: { role }, fail, result, now: () => new Date().toISOString() });
  const call = async (org, body, role) => (await auditChainAction(body, ctx(org, role))).json();
  const createOrg = async user => {
    const res = await processOffice(new Request('https://test.local/api/office', {
      method: 'POST', headers: { origin: 'https://test.local', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create_org', name: user + ' 기관' }),
    }), db, { id: user, email: user + '@example.test', name: user });
    assert.equal(res.status, 201);
    return (await res.json()).id;
  };
  let n = 0;
  const add = (org, count = 1) => {
    const insert = sql.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?,?)');
    for (let i = 0; i < count; i++) insert.run('a' + String(++n).padStart(6, '0'), org, 'actor', null, '작업', '내용 ' + n + '번', '2026-01-01T00:00:00.000Z');
  };
  const count = org => sql.prepare('SELECT COUNT(*) n FROM audit WHERE org_id=?').get(org).n;
  const chain = org => sql.prepare('SELECT * FROM audit_chain WHERE org_id=? ORDER BY seq').all(org);
  return { sql, ctx, call, createOrg, add, count, chain };
}

test('seals in order with the documented hash and is idempotent', async () => {
  const { sql, ctx, createOrg, add, count, chain } = setup();
  const org = await createOrg('owner');
  add(org, 90);
  await sealAudit(ctx(org));
  const rows = chain(org);
  assert.equal(rows.length, count(org));
  const a = sql.prepare('SELECT * FROM audit WHERE id=?').get(rows[0].audit_id);
  const expected = createHash('sha256').update('0'.repeat(64) + '\n' + JSON.stringify([1, a.id, a.org_id, a.actor_id, a.document_id, a.action, a.detail, a.created_at])).digest('hex');
  assert.equal(rows[0].hash, expected);
  assert.equal(rows[1].prev_hash, rows[0].hash);
  assert.deepEqual(await sealAudit(ctx(org)), { sealed: 0, head: { seq: rows.length, hash: rows.at(-1).hash } });
  assert.equal(chain(org).length, rows.length);
});

test('concurrent sealing keeps one row per sequence; failures do not throw', async () => {
  const { ctx, add, count, createOrg, chain, call } = setup();
  const org = await createOrg('owner');
  add(org, 60);
  await Promise.all([sealAudit(ctx(org)), sealAudit(ctx(org))]);
  const rows = chain(org);
  assert.equal(rows.length, count(org));
  assert.deepEqual(rows.map(r => r.seq), rows.map((_, i) => i + 1));
  assert.equal((await call(org, { action: 'audit_verify' })).ok, true);
  assert.deepEqual(await sealAudit({ ...ctx(org), all: async () => { throw new Error('down'); } }), { sealed: 0, head: null });
});

test('records cannot be updated or deleted; tampering is reported', async () => {
  const { sql, call, add, createOrg } = setup();
  const org = await createOrg('owner');
  add(org, 5);
  assert.equal((await call(org, { action: 'audit_verify' })).ok, true);
  for (const statement of ["UPDATE audit SET detail='x'", 'DELETE FROM audit', "UPDATE audit_chain SET hash='x'", 'DELETE FROM audit_chain']) {
    assert.throws(() => sql.exec(statement), /AUDIT_APPEND_ONLY/);
  }
  sql.exec('DROP TRIGGER audit_append_only_update; DROP TRIGGER audit_append_only_delete; DROP TRIGGER audit_chain_append_only_delete');
  const third = sql.prepare('SELECT audit_id FROM audit_chain WHERE org_id=? AND seq=3').get(org).audit_id;
  const saved = sql.prepare('SELECT * FROM audit WHERE id=?').get(third);
  const set = sql.prepare('UPDATE audit SET detail=? WHERE id=?');
  set.run('조작', third);
  let r = await call(org, { action: 'audit_verify' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.firstBroken, { seq: 3, audit_id: third, reason: 'hash' });
  set.run(saved.detail, third);
  sql.prepare('DELETE FROM audit WHERE id=?').run(third);
  assert.equal((await call(org, { action: 'audit_verify' })).firstBroken.reason, 'missing');
  sql.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?,?)').run(...Object.values(saved));
  sql.prepare('DELETE FROM audit_chain WHERE org_id=? AND seq=2').run(org);
  r = await call(org, { action: 'audit_verify' });
  assert.deepEqual([r.firstBroken.seq, r.firstBroken.reason], [2, 'prev']);
  assert.equal((await call(org, { action: 'audit_verify', fromSeq: 3 })).firstBroken.reason, 'prev');
});

test('admin only, institutions are isolated, anchors are compared', async () => {
  const { call, add, createOrg, chain } = setup();
  const org = await createOrg('owner'), other = await createOrg('outsider');
  add(org, 3); add(other, 2);
  for (const action of ['audit_verify', 'audit_page', 'audit_export']) {
    for (const role of ['manager', 'finance', 'staff']) await assert.rejects(call(org, { action }, role), { status: 403 });
  }
  const page = await call(org, { action: 'audit_page', limit: 2 });
  assert.equal(page.hasMore, true);
  assert.ok(page.rows[0].seq > page.rows[1].seq);
  const rest = await call(org, { action: 'audit_page', beforeSeq: page.rows[1].seq });
  const exported = await call(org, { action: 'audit_export' });
  assert.equal(exported.rows.length, page.rows.length + rest.rows.length);
  assert.equal(exported.nextSeq, null);
  const foreign = await call(other, { action: 'audit_export' });
  assert.ok(foreign.rows.every(r => !exported.rows.some(x => x.id === r.id)));
  assert.equal((await call(org, { action: 'audit_page', query: '내용 4번' })).rows.length, 0);
  assert.equal((await call(org, { action: 'audit_page', query: '내용 2번' })).rows.length, 1);
  assert.equal((await call(org, { action: 'audit_page', documentId: 'none' })).rows.length, 0);
  await assert.rejects(call(org, { action: 'audit_page', limit: 201 }), { status: 400 });

  const head = chain(org).at(-1);
  const match = hash => call(org, { action: 'audit_verify', expectedHead: { seq: head.seq, hash } });
  assert.equal((await match(head.hash)).anchorMatch, true);
  assert.equal((await match(head.hash.slice(0, 16).replace(/(.{4})/g, '$1 '))).anchorMatch, true);
  const wrong = await match(chain(other).at(-1).hash);
  assert.deepEqual([wrong.anchorMatch, wrong.ok], [false, false]);
  await assert.rejects(match('12'), { status: 400 });
});

test('verifies 2,001 records over two calls and exports them in pages', async () => {
  const { call, add, count, createOrg } = setup();
  const org = await createOrg('owner');
  add(org, 2001 - count(org));
  const first = await call(org, { action: 'audit_verify' });
  assert.deepEqual([first.ok, first.checked, first.unsealed, first.nextSeq], [true, 2000, 0, 2001]); // 기관 생성 기록은 이미 봉인되어 있다
  const second = await call(org, { action: 'audit_verify', fromSeq: first.nextSeq });
  assert.deepEqual([second.ok, second.checked, second.total, second.unsealed, second.nextSeq], [true, 1, 2001, 0, null]);
  let fromSeq = 1, rows = 0;
  while (fromSeq) {
    const r = await call(org, { action: 'audit_export', fromSeq });
    assert.ok(r.rows.length <= 1000);
    rows += r.rows.length; fromSeq = r.nextSeq;
  }
  assert.equal(rows, 2001);
});

test('audit tab loads, verifies, escapes text and exports safe CSV', async () => {
  const blobs = [], calls = [];
  const box = { innerHTML: '', querySelector: () => null };
  const replies = {
    audit_page: { rows: [{ seq: 1, actor_id: 'u', action: '<b>', detail: '=1+1', created_at: 'now' }], hasMore: false },
    audit_verify: { ok: true, checked: 1, total: 1, unsealed: 0, nextSeq: null, head: { seq: 1, hash: 'abcd'.repeat(16) }, anchorMatch: null, firstBroken: null },
    audit_export: { rows: [{ seq: 1, actor_id: 'u', action: 'a', detail: '=1+1', created_at: 'now', hash: 'ff' }], nextSeq: null },
  };
  const c = vm.createContext({
    org: 'o', tab: 'audit', say() {}, date: x => x, name: () => '직원', setTimeout() {},
    esc: x => String(x ?? '').replace(/[&<>"]/g, s => '&#' + s.charCodeAt(0) + ';'),
    api: async body => { calls.push(body.action); return replies[body.action]; },
    Blob: class { constructor(parts) { blobs.push(parts[0]); } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    document: { createElement: () => ({ click() {} }) },
  });
  vm.runInContext(fs.readFileSync('public/office/audit-chain.js', 'utf8'), c);
  c.box = box;
  const tick = () => new Promise(r => setImmediate(r));
  vm.runInContext('renderAuditChain(box)', c); await tick();
  assert.ok(box.innerHTML.includes('&#60;b&#62;'));
  const click = kind => { c.button = { dataset: { audit: kind } }; return vm.runInContext('auditChainClick(button)', c); };
  assert.equal(click('verify'), true); await tick();
  assert.ok(box.innerHTML.includes('1건 모두 이상 없음 · 확인값 abcd abcd abcd abcd'));
  click('export'); await tick();
  assert.ok(blobs[0].startsWith('\ufeff') && blobs[0].includes('"\'=1+1"') && blobs[0].includes('마지막 확인값'));
  assert.deepEqual(calls, ['audit_page', 'audit_verify', 'audit_export']);
  assert.equal(vm.runInContext('auditChainClick({dataset:{}})', c), false);
});
