import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processOffice } from '../lib/office.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const origin = 'https://t.local';
function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const all = (sql, ...args) => sqlite.prepare(sql).all(...args).map(x => ({ ...x }));
  for (const org of ['org', 'away']) sqlite.prepare('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)').run(org, org, '2020-01-01T00:00:00.000Z');
  for (const [org, id, role] of [['org', 'boss', 'admin'], ['org', 'lead', 'manager'], ['org', 'chief', 'manager'], ['org', 'worker', 'staff'], ['org', 'gone', 'retired'], ['away', 'far', 'admin']])
    sqlite.prepare('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)').run(org, id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite);
  const call = async (who, b, status = 200, extra = '') => {
    const r = await processOffice(new Request(origin + '/api/office?org=' + (who === 'far' ? 'away' : 'org') + extra, b ? { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(b) } : {}), db, { id: who, email: who + '@example.org', name: who });
    const body = await r.json(); assert.equal(r.status, status, JSON.stringify([who, b, body])); return body;
  };
  const save = (who, b, status) => call(who, { action: 'announce_save', title: '연말 근무 안내', body: '31일은 오후 3시까지 근무합니다.', ...b }, status);
  const list = async who => (await call(who)).announcements, open = (who, id, status) => call(who, { action: 'announce_open', id }, status);
  return { all, call, save, list, open };
}

test('opening an announcement marks it read, and only its writer and admins see who read it', async t => {
  const o = office(t);
  await o.save('worker', {}, 403); await o.save('lead');
  const [a] = await o.list('worker'); assert.deepEqual([a.title, a.seen, 'body' in a], ['연말 근무 안내', 0, false]);
  assert.equal((await o.list('lead'))[0].seen, 1, '올린 사람은 읽은 것으로 본다');
  const seen = await o.open('worker', a.id); assert.equal(seen.notice.body, '31일은 오후 3시까지 근무합니다.'); assert.equal(seen.may, false); assert.equal('reads' in seen, false);
  assert.equal((await o.list('worker'))[0].seen, 1);
  const own = await o.open('lead', a.id);
  assert.deepEqual(own.reads.map(r => [r.user_id, !!r.read_at]), [['boss', false], ['chief', false], ['worker', true]]);
  assert.equal('reads' in await o.open('chief', a.id), false);
  assert.ok((await o.open('boss', a.id)).reads);
  await o.open('far', a.id, 404); assert.deepEqual(await o.list('far'), []);
});

test('editing keeps the read marks unless it asks everyone again', async t => {
  const o = office(t); await o.save('lead'); const [{ id }] = await o.list('lead');
  await o.open('worker', id);
  await o.save('chief', { id, version: 1 }, 403);
  await o.save('lead', { id, version: 1, body: '오타를 고침' }); assert.equal((await o.list('worker'))[0].seen, 1);
  await o.save('lead', { id, version: 1, body: '늦은 저장' }, 409);
  await o.save('boss', { id, version: 2, body: '시간이 바뀜', again: true, pinned: true });
  const [again] = await o.list('worker'); assert.deepEqual([again.seen, again.pinned], [0, 1]);
  await o.save('lead'); assert.deepEqual((await o.list('worker')).map(x => x.pinned), [1, 0], '중요 공지가 먼저 온다');
  await o.open('worker', id);
  await o.call('chief', { action: 'announce_delete', id, version: 3 }, 403);
  await o.call('lead', { action: 'announce_delete', id, version: 2 }, 409);
  await o.call('lead', { action: 'announce_delete', id, version: 3 });
  assert.equal(o.all('SELECT count(*) n FROM announcement_reads WHERE announcement_id=?', id)[0].n, 0);
  await o.open('worker', id, 404);
  assert.deepEqual(o.all("SELECT action FROM audit ORDER BY rowid").map(x => x.action), ['공지 등록', '공지 수정', '공지 수정 · 다시 확인', '공지 등록', '공지 삭제']);
});

test('news tells others about a new announcement until they read it', async t => {
  const o = office(t), since = new Date(Date.now() - 1000).toISOString(); await o.save('lead');
  const news = async who => (await o.call(who, null, 200, '&notices=1&since=' + since)).items.map(x => x.kind);
  assert.deepEqual(await news('worker'), ['announce']); assert.deepEqual(await news('lead'), []);
  await o.open('worker', (await o.list('worker'))[0].id); assert.deepEqual(await news('worker'), []);
});

test('empty or too long announcements are refused', async t => {
  const o = office(t);
  for (const b of [{ title: '' }, { body: ' ' }, { title: '가'.repeat(101) }, { body: '가'.repeat(5001) }]) await o.save('boss', b, 400);
  await o.save('boss', { id: 'none' }, 404); assert.equal((await o.list('boss')).length, 0);
});
