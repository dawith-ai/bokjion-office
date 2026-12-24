import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { openDatabase, officeAdapter } from '../selfhost/database.mjs';
import { processOffice } from '../lib/office.mjs';
import { metricLinkAction, applyMetricLinks, metricLinkData } from '../lib/metric-links.mjs';

test('document metric links: draft, submit, apply once after approval', async () => {
  const sql = openDatabase(':memory:'), db = officeAdapter(sql);
  async function request(id, org, payload, status = 200) {
    const res = await processOffice(new Request('https://test.local/api/office' + (org ? '?org=' + org : ''), {
      method: 'POST', headers: { origin: 'https://test.local', 'content-type': 'application/json' }, body: JSON.stringify(payload),
    }), db, { id, email: id + '@example.test', name: id });
    const body = await res.json();
    assert.equal(res.status, status, JSON.stringify(body));
    return body;
  }
  const q = (s, ...a) => db.prepare(s).bind(...a);
  const all = async (s, ...a) => (await q(s, ...a).all()).results;
  const one = (s, ...a) => q(s, ...a).first();
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const required = (x, n, label) => { if (typeof x !== 'string' || !x.trim() || x.trim().length > n) fail(400, label + '을(를) 확인해 주세요.'); return x.trim(); };
  const result = (data, status = 200) => Response.json(data, { status });
  const { id: org } = await request('owner', '', { action: 'create_org', name: '기관' }, 201);
  const { id: foreign } = await request('outsider', '', { action: 'create_org', name: '다른 기관' }, 201);
  for (const [id, role] of [['boss', 'manager'], ['writer', 'staff'], ['other', 'staff']]) {
    await request('owner', org, { action: 'invite', email: id + '@example.test', role });
    await request(id, org, { action: 'join' });
  }
  const ctx = async (id, o = org) => ({
    q, one, all, db, org: o, m: await one('SELECT * FROM members WHERE org_id=? AND user_id=?', o, id), user: { id },
    now: () => new Date().toISOString(), uuid: () => crypto.randomUUID(), fail, required, result,
  });
  const act = async (id, payload, status = 200) => {
    try {
      const res = await metricLinkAction(payload, await ctx(id));
      assert.equal(res.status, status);
      return await res.json();
    } catch (e) {
      if (!e.status) throw e;
      assert.equal(e.status, status, e.message);
    }
  };
  const makeMetric = async (who, o, code) => {
    const { id: projectId } = await request(who, o, { action: 'project_create', year: 2026, code, name: '사업', owner: who }, 201);
    return (await request(who, o, { action: 'metric_create', projectId, name: '참여 ' + code, unit: '명', plan: Array(12).fill(10) }, 201)).id;
  };
  const metric = await makeMetric('owner', org, 'S001'), full = await makeMetric('owner', org, 'S002'), alien = await makeMetric('outsider', foreign, 'F1');
  sql.prepare('UPDATE metrics SET actual=? WHERE id=?').run(JSON.stringify(Array(12).fill(5)), metric);
  sql.prepare('UPDATE metrics SET actual=? WHERE id=?').run(JSON.stringify(Array(12).fill(999999999)), full);
  const draft = async () => (await request('writer', org, { action: 'create_draft', title: '일지', kind: '업무일지', body: '본문', approvers: ['boss'] }, 201)).id;
  const submit = id => request('writer', org, { action: 'submit_draft', id, version: 1 });
  const links = [{ metricId: metric, month: 3, value: 12 }, { metricId: full, month: 3, value: 2 }];
  const count = id => sql.prepare('SELECT count(*) n FROM document_metric_links WHERE doc_id=?').get(id).n;
  const actual = id => JSON.parse(sql.prepare('SELECT actual FROM metrics WHERE id=?').get(id).actual);
  const audits = () => sql.prepare("SELECT detail FROM audit WHERE action='사업실적 자동 반영'").all().map(x => x.detail);

  const doc = await draft();
  const set = (value, status, who = 'writer', docId = doc) => act(who, { action: 'metric_link_set', docId, links: value }, status);
  await set(links, 404, 'owner');
  await set([{ metricId: alien, month: 1, value: 1 }], 404);
  await set(Array.from({ length: 7 }, (_, i) => ({ metricId: metric, month: i + 1, value: 1 })), 400);
  await set([links[0], links[0]], 400);
  for (const bad of [{ month: 13 }, { month: 1.5 }, { value: 0 }, { value: 1.5 }, { value: '3' }]) await set([{ ...links[0], ...bad }], 400);
  assert.equal((await set(links)).count, 2);
  assert.equal((await set(links)).count, 2);
  assert.equal(count(doc), 2);
  await act('other', { action: 'metric_link_list', docId: doc }, 404);
  assert.equal((await act('writer', { action: 'metric_link_list', docId: doc })).links.length, 2);

  await submit(doc);
  assert.equal(count(doc), 2);
  await set([], 404);
  assert.deepEqual(await applyMetricLinks(await ctx('writer'), doc), { applied: 0 });
  assert.deepEqual(await act('boss', { action: 'metric_link_apply', docId: doc }), { ok: true, applied: 0, remaining: 2 });
  await request('boss', org, { action: 'approve', id: doc, version: sql.prepare('SELECT version FROM documents WHERE id=?').get(doc).version });
  // The lead may already apply on final approval, so assert the end state, not who applied.
  await act('other', { action: 'metric_link_apply', docId: doc }, 403);
  const first = await act('writer', { action: 'metric_link_apply', docId: doc });
  assert.equal(first.remaining, 1);
  assert.deepEqual(actual(metric), [5, 5, 17, 5, 5, 5, 5, 5, 5, 5, 5, 5]);
  assert.equal(actual(full)[2], 999999999);
  assert.equal(sql.prepare('SELECT version FROM metrics WHERE id=?').get(metric).version, 2);
  assert.deepEqual(await act('writer', { action: 'metric_link_apply', docId: doc }), { ok: true, applied: 0, remaining: 1 });
  assert.equal(actual(metric)[2], 17);
  assert.deepEqual(audits(), ['S001 참여 S001 3월 +12']);
  assert.throws(() => sql.prepare('UPDATE document_metric_links SET value=1 WHERE applied_at IS NOT NULL').run(), /METRIC_LINK_APPLIED/);
  assert.throws(() => sql.prepare('DELETE FROM document_metric_links WHERE applied_at IS NOT NULL').run(), /METRIC_LINK_APPLIED/);
  assert.equal((await act('boss', { action: 'metric_link_list', docId: doc })).links.length, 2);
  await act('other', { action: 'metric_link_list', docId: doc }, 404);
  const waiting = async id => (await metricLinkData(await ctx(id))).metricLinks.waiting;
  assert.deepEqual((await waiting('boss')).map(x => [x.doc_id, x.title, x.count]), [[doc, '일지', 1]]);
  assert.equal((await waiting('writer')).length, 1);
  assert.equal((await waiting('other')).length, 0);

  const gone = await draft();
  await set([links[0]], 200, 'writer', gone);
  await request('writer', org, { action: 'delete_draft', id: gone, version: 1 });
  assert.equal(count(gone), 0);
});

test('metric link UI: editor, read, sync and status', async () => {
  const calls = [];
  const c = vm.createContext({
    document: { addEventListener() {} }, setTimeout,
    esc: x => String(x ?? '').replace(/[&<>"']/g, ch => '&#' + ch.charCodeAt(0) + ';'),
    date: x => x, api: async b => { calls.push(b); return { ok: true }; },
    data: { user: { id: 'u' }, role: 'staff', modules: { projects: [{ id: 'p', year: new Date().getFullYear(), code: 'S', name: '<b>' }], metrics: [{ id: 'm', project_id: 'p', name: '인원', unit: '명' }] } },
  });
  vm.runInContext(fs.readFileSync('public/office/metric-links.js', 'utf8'), c);
  const run = code => vm.runInContext(code, c);
  const html = run('metricLinkEditor([{metricId:"m",month:3,value:12}])');
  assert.match(html, /value="m" selected/);
  assert.doesNotMatch(html, /<b>/);
  await run('metricLinkSync("d",[])');
  await run('metricLinkSync("d",[{metricId:"m",month:3,value:12}])');
  await run('metricLinkSync("d",[{metricId:"m",month:3,value:12}])');
  await run('metricLinkSync("d",[])');
  assert.deepEqual(calls.map(x => x.links.length), [1, 0]);
  const link = '{year:2026,project_code:"S",project_name:"n",metric_name:"x",unit:"명",month:3,value:1,applied_at:null}';
  const view = status => run(`MetricLinks.detailHtml({id:"d",status:"${status}",author_id:"u",approvers:[]},[${link}])`);
  assert.match(view('pending'), /결재 완료 후 반영/);
  assert.match(view('rejected'), /미반영/);
  assert.doesNotMatch(view('rejected'), /data-metric-apply/);
  assert.match(view('approved'), /data-metric-apply="d"/);
});
