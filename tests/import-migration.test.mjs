import assert from 'node:assert/strict';
import { openDatabase, officeAdapter } from '../selfhost/database.mjs';
import { processOffice } from '../lib/office.mjs';

const sql = openDatabase(':memory:');
const base = officeAdapter(sql);
let beforeBatch = null;
const db = {
  prepare: base.prepare,
  batch(stmts) {
    if (beforeBatch) {
      const fn = beforeBatch;
      beforeBatch = null;
      fn();
    }
    return base.batch(stmts);
  },
};
const actor = id => ({ id, email: id + '@example.test', name: id });
async function request(id, org, payload, status = 200) {
  const res = await processOffice(
    new Request('https://test.local/api/office' + (org ? '?org=' + org : ''), payload ? {
      method: 'POST', headers: { origin: 'https://test.local', 'content-type': 'application/json' }, body: JSON.stringify(payload),
    } : {}), db, actor(id));
  const body = await res.json();
  assert.equal(res.status, status, JSON.stringify(body));
  return body;
}
const { id: org } = await request('owner', '', { action: 'create_org', name: '이관 기관' }, 201);
const { id: foreign } = await request('outsider', '', { action: 'create_org', name: '다른 기관' }, 201);
await request('owner', org, { action: 'invite', email: 'staff@example.test', role: 'staff' });
await request('staff', org, { action: 'join' });
const project = (code, ownerId = 'staff', name = '사업 ' + code) => ({ code, ownerId, name });
const p = (action, rows, year = 2026) => ({ action, type: 'projects', year, rows });
const metric = (code, name = '참여 인원', overrides = {}) => ({ code, name, unit: '명', plan: Array(12).fill('12'), actual: Array(12).fill(8), ...overrides });
const met = (action, rows, year = 2026) => ({ action, type: 'metrics', year, rows });
const projects = () => sql.prepare('SELECT * FROM projects WHERE org_id=? ORDER BY code').all(org);
const metrics = () => sql.prepare('SELECT * FROM metrics WHERE org_id=? ORDER BY name').all(org);

try {
  // Role and tenant checks precede all preview or commit reads/writes.
  await request('staff', org, p('migration_preview', [project('S01')]), 403);
  await request('staff', org, p('migration_commit', [project('S01')]), 403);
  await request('outsider', org, p('migration_preview', [project('S01')]), 403);
  await request('outsider', foreign, p('migration_commit', [project('S01')]), 400);
  await request('owner', org, p('migration_preview', Array(51).fill(project('S01'))), 400);
  await request('owner', org, p('migration_preview', [project('S01')], '0x7ea'), 400);
  const invalid = await request('owner', org, p('migration_preview', [
    project('S01'), project(' S01 '), project('S02', 'outsider'), { ...project('S03'), name: '' }, project('S04', 'staff', '제어\u0000문자'),
  ]));
  assert.equal(invalid.ok, false);
  assert.deepEqual(invalid.errors.map(x => x.row), [3, 4, 5, 6]);
  assert.equal(projects().length, 0);
  await request('owner', org, p('migration_commit', [project('S01'), project('S02', 'outsider')]), 400);
  assert.equal(projects().length, 0);
  const preview = await request('owner', org, p('migration_preview', [project(' S01 '), project('S02')]));
  assert.deepEqual(preview, { ok: true, count: 2, errors: [], rows: [project('S01', 'staff', '사업  S01'), project('S02')] });
  assert.equal(projects().length, 0);
  await request('owner', org, p('migration_commit', preview.rows));
  assert.equal(projects().length, 2);
  assert.deepEqual(projects().map(x => x.owner_id), ['staff', 'staff']);
  assert.equal(sql.prepare("SELECT count(*) n FROM audit WHERE org_id=? AND action='사업 일괄 이관'").get(org).n, 1);
  const dup = await request('owner', org, p('migration_preview', [project('S01'), project('S03')]));
  assert.equal(dup.ok, false);
  await request('owner', org, p('migration_commit', [project('S01'), project('S03')]), 409);
  assert.equal(projects().length, 2);
  // A duplicate appearing AFTER prevalidation must block the other incoming row.
  beforeBatch = () => sql.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)').run('race-p', org, 2026, 'S03', '동시 등록', 'staff');
  await request('owner', org, p('migration_commit', [project('S03'), project('S04')]), 409);
  assert.deepEqual(projects().map(x => x.code), ['S01', 'S02', 'S03']);
  assert.equal(sql.prepare("SELECT count(*) n FROM audit WHERE org_id=? AND action='사업 일괄 이관'").get(org).n, 1);
  // Admin revocation after prevalidation must block the whole batch.
  beforeBatch = () => sql.prepare("UPDATE members SET role='manager' WHERE org_id=? AND user_id='owner'").run(org);
  await request('owner', org, p('migration_commit', [project('S04'), project('S05')]), 409);
  sql.prepare("UPDATE members SET role='admin' WHERE org_id=? AND user_id='owner'").run(org);
  assert.equal(projects().length, 3);

  await request('staff', org, met('migration_preview', [metric('S01')]), 403);
  const badMetrics = await request('owner', org, met('migration_preview', [
    metric('S01'), metric('S01'), metric('없는 사업'), metric('S02', '금액', { actual: Array(11).fill(2) }),
    metric('S02', '불량 값', { plan: [...Array(11).fill(2), false] }),
    metric('S02', '초과 값', { actual: [...Array(11).fill(2), 1000000001] }),
  ]));
  assert.deepEqual(badMetrics.errors.map(x => x.row), [3, 4, 5, 6, 7]);
  await request('owner', org, met('migration_commit', [metric('S01'), metric('없는 사업')]), 400);
  await request('owner', org, met('migration_commit', [metric('S01')], 2027), 400);
  assert.equal(metrics().length, 0);
  const mPreview = await request('owner', org, met('migration_preview', [metric('S01'), metric('S02')]));
  assert.equal(mPreview.ok, true);
  assert.deepEqual(mPreview.rows[0].plan, Array(12).fill(12));
  assert.equal(metrics().length, 0);
  await request('owner', org, met('migration_commit', mPreview.rows));
  assert.equal(metrics().length, 2);
  assert.ok(metrics().every(x => x.version === 1 && JSON.parse(x.actual).reduce((a,b) => a+b, 0) === 96));
  await request('owner', org, met('migration_commit', [metric('S02'), metric('S01', '다른 지표')]), 409);
  assert.equal(metrics().length, 2);
  const pId = projects().find(x => x.code === 'S03').id;
  beforeBatch = () => sql.prepare('INSERT INTO metrics VALUES (?,?,?,?,?,?,?,1)').run('raced-m', org, pId, '동시 지표', '명', '[]', '[]');
  await request('owner', org, met('migration_commit', [metric('S01', '미등록 지표'), metric('S03', '동시 지표')]), 409);
  assert.equal(metrics().length, 3);
  assert.ok(!metrics().some(x => x.name === '미등록 지표'));
  assert.equal(sql.prepare("SELECT count(*) n FROM audit WHERE org_id=? AND action='성과지표 일괄 이관'").get(org).n, 1);
  console.log('PASS: migration preview/commit, institution/admin scoping, row validation, duplicate guards, guarded atomic race handling, monthly plan/actual integrity');
} finally {
  sql.close();
}
