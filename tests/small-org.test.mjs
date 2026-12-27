import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import { templateChainFor } from '../lib/admin-settings.mjs';
import { processOffice } from '../lib/office.mjs';
import { defaultSettings } from '../lib/org-settings.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const org = 'org', time = '2026-12-24T00:00:00.000Z';
const people = { admin: 'admin', head: 'manager', chief: 'manager', worker: 'staff', gone: 'retired' };

function office(t) {
  const sqlite = openDatabase(':memory:');
  t.after(() => sqlite.close());
  const run = (sql, ...args) => sqlite.prepare(sql).run(...args);
  const get = (sql, ...args) => sqlite.prepare(sql).get(...args);
  for (const id of [org, 'other']) run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', id, id, time);
  const join = (o, id, role) => run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', o, id, id + '@example.org', id, role);
  for (const [id, role] of Object.entries(people)) join(org, id, role);
  join('other', 'outsider', 'staff');
  const db = officeAdapter(sqlite), transact = db.batch;
  let beforeBatch;
  db.batch = statements => { const callback = beforeBatch; beforeBatch = null; callback?.(); return transact(statements); };

  async function service(actor, b, expected = 200) {
    const response = await processOffice(new Request('https://test.local/api/office?org=' + org, { method: 'POST',
      headers: { origin: 'https://test.local', 'content-type': 'application/json' }, body: JSON.stringify(b) }),
    db, { id: actor, email: actor + '@example.org', name: actor });
    const body = await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    return body;
  }
  return {
    service, run, get,
    race: callback => { beforeBatch = callback; },
    ownFinal(on, headUserId = 'head') {
      const body = JSON.stringify({ ...defaultSettings(), approval: { headUserId, selfFinal: on, defaultChain: [] } });
      run(`INSERT INTO org_settings(org_id,body,version,updated_by,updated_at) VALUES(?,?,1,'admin',?)
        ON CONFLICT(org_id) DO UPDATE SET body=excluded.body`, org, body, time);
    },
    template: async (name, approvers) => (await service('admin', { action: 'admin_template_create', name, kind: '일반 기안', title: name, body: '본문', approvers }, 201)).id,
    role: id => get('SELECT role FROM members WHERE org_id=? AND user_id=?', org, id).role,
    audits: action => get('SELECT count(*) n FROM audit WHERE org_id=? AND action=?', org, action).n,
    documents: () => get('SELECT count(*) n FROM documents').n,
    chain: id => JSON.parse(get('SELECT approvers FROM documents WHERE id=?', id).approvers),
  };
}

// Both ways to send a template: directly, and through a saved draft.
const direct = (o, actor, templateId, status = 201) =>
  o.service(actor, { action: 'admin_template_submit', templateId, version: 1, title: '제목', body: '본문' }, status);
const makeDraft = (o, actor, templateId, status = 201) =>
  o.service(actor, { action: 'create_draft', templateId, templateVersion: 1, title: '제목', body: '본문' }, status);
const viaDraft = async (o, actor, templateId) => {
  const { id } = await makeDraft(o, actor, templateId);
  return o.service(actor, { action: 'submit_draft', id, version: 1 });
};

test('templateChainFor keeps the author only as the final own approval', () => {
  assert.deepEqual(templateChainFor(['a', 'b', 'c'], 'b', true), ['a', 'c']);
  assert.deepEqual(templateChainFor(['a', 'b'], 'b', true), ['a', 'b']);
  assert.deepEqual(templateChainFor(['a', 'b'], 'b', false), ['a']);
  assert.deepEqual(templateChainFor(['a'], 'a', false), []);
  assert.deepEqual(templateChainFor(['a', 'b'], 'x', false), ['a', 'b']);
});

for (const [label, submit] of [['direct', direct], ['draft', viaDraft]]) {
  test(`template submission skips the author's step (${label})`, async t => {
    const o = office(t), both = await o.template('둘', ['chief', 'head']), alone = await o.template('혼자', ['head']);
    assert.deepEqual(o.chain((await submit(o, 'chief', both)).id), ['head']);
    assert.deepEqual(o.chain((await submit(o, 'worker', both)).id), ['chief', 'head']);
    const refuse = label === 'direct' ? direct : makeDraft;
    assert.match((await refuse(o, 'head', alone, 400)).error, /결재자가 본인뿐입니다/);
    o.ownFinal(true, 'chief');
    await refuse(o, 'head', alone, 400);
    assert.deepEqual(o.chain((await submit(o, 'chief', both)).id), ['head'], 'the head is not last here');
    o.ownFinal(true);
    const { id } = await submit(o, 'head', alone);
    assert.deepEqual(o.chain(id), ['head']);
    const { version, status } = o.get('SELECT version,status FROM documents WHERE id=?', id);
    assert.equal(status, 'pending', 'never approved automatically');
    assert.equal((await o.service('head', { action: 'approve', id, version })).status, 'approved');
  });
}

test('changes made just before a submission is written are refused', async t => {
  const o = office(t), id = await o.template('둘', ['chief', 'head']), alone = await o.template('혼자', ['head']);
  const swap = chain => () => o.run('UPDATE approval_templates SET approvers=? WHERE id=?', JSON.stringify(chain), id);
  o.race(swap(['admin']));
  await direct(o, 'worker', id, 409);
  swap(['chief', 'head'])();
  const { id: draft } = await makeDraft(o, 'worker', id);
  o.race(swap(['admin']));
  await o.service('worker', { action: 'submit_draft', id: draft, version: 1 }, 409);

  o.ownFinal(true);
  const saved = await makeDraft(o, 'head', alone);
  const plain = await o.service('head', { action: 'create_draft', title: '제목', body: '본문', approvers: ['head'] }, 201);
  o.race(() => o.ownFinal(false));
  await direct(o, 'head', alone, 409);
  for (const { id: own } of [saved, plain]) {
    o.ownFinal(true);
    o.race(() => o.ownFinal(false));
    await o.service('head', { action: 'submit_draft', id: own, version: 1 }, 409);
    await o.service('head', { action: 'submit_draft', id: own, version: 1 }, 400);
    o.ownFinal(true);
    o.race(() => o.ownFinal(true, 'chief'));
    await o.service('head', { action: 'submit_draft', id: own, version: 1 }, 409);
  }
  assert.equal(o.documents(), 0);
  assert.equal(o.audits('문서 상신'), 0);
  o.ownFinal(true);
  for (const { id: own } of [saved, plain]) await o.service('head', { action: 'submit_draft', id: own, version: 1 });
});

test('admin_grant checks the actor, the target and the expected role', async t => {
  const o = office(t), grant = (userId, expectedRole, status, actor = 'admin') =>
    o.service(actor, { action: 'admin_grant', userId, expectedRole }, status);
  for (const actor of ['head', 'worker']) await grant('worker', 'staff', 403, actor);
  await grant('gone', 'retired', 409);
  await grant('outsider', 'staff', 404);
  await grant('head', 'staff', 409);
  await grant('admin', 'admin', 409);
  o.race(() => o.run("UPDATE members SET role='retired' WHERE org_id=? AND user_id='head'", org));
  await grant('head', 'manager', 409);
  o.race(() => o.run("UPDATE members SET role='staff' WHERE org_id=? AND user_id='admin'", org));
  await grant('worker', 'staff', 409);
  assert.equal(o.role('worker'), 'staff');
  assert.equal(o.audits('관리자 지정'), 0);
  o.run("UPDATE members SET role='admin' WHERE org_id=? AND user_id='admin'", org);
  await grant('worker', 'staff', 200);
  assert.equal(o.role('worker'), 'admin');
  assert.equal(o.audits('관리자 지정'), 1);
  await o.service('admin', { action: 'admin_member_save', userId: 'chief', role: 'admin', expectedRole: 'manager', departmentId: '', expectedDepartmentId: '' }, 403);
});

test('admin_release always leaves one admin and keeps approval duties', async t => {
  const o = office(t), release = (userId, role, status = 200, actor = 'admin') =>
    o.service(actor, { action: 'admin_release', userId, role }, status);
  const setRole = (id, role) => o.run('UPDATE members SET role=? WHERE org_id=? AND user_id=?', role, org, id);
  await release('admin', 'manager', 400);
  await release('chief', 'staff', 409);
  await release('outsider', 'staff', 404);
  await o.service('admin', { action: 'admin_grant', userId: 'chief', expectedRole: 'manager' });
  await release('chief', 'staff', 403, 'worker');
  for (const role of ['admin', 'retired', undefined]) await release('chief', role, 400);

  // Two admins release each other: both passed the check, and only the first write counts.
  o.race(() => setRole('admin', 'manager'));
  await release('chief', 'manager', 409);
  assert.equal(o.role('chief'), 'admin');
  setRole('admin', 'admin');

  const template = await o.template('국장 결재', ['chief']);
  await release('chief', 'staff', 409);
  const { id } = await direct(o, 'worker', template);
  await o.service('admin', { action: 'admin_template_delete', id: template, version: 1 });
  await release('chief', 'staff', 409);
  assert.equal(o.audits('관리자 해제'), 0);
  await release('chief', 'finance');
  assert.equal(o.role('chief'), 'finance', 'an approving role may keep its documents');
  await o.service('chief', { action: 'approve', id, version: 1 });
  await o.service('chief', { action: 'admin_department_create', name: '부서' }, 403);
  await release('chief', 'staff', 409);
  assert.equal(o.audits('관리자 해제'), 1);
  assert.equal(o.get("SELECT detail FROM audit WHERE action='관리자 해제'").detail, 'chief · 회계 담당');
  assert.equal(o.get("SELECT count(*) n FROM members WHERE org_id=? AND role='admin'", org).n, 1);
});

// --- Screens ---
function screen(overrides = {}) {
  const elements = {}, element = () => ({ innerHTML: '', textContent: '', addEventListener() {}, insertAdjacentHTML() {},
    querySelector: () => ({ remove() {}, addEventListener() {} }), querySelectorAll: () => [] });
  const listeners = [], document = { getElementById: id => elements[id] ??= element(), addEventListener: (type, fn) => listeners.push([type, fn]) };
  const context = vm.createContext({ document, console, URL, URLSearchParams, window: {}, setTimeout: () => 0, clearTimeout() {}, confirm: () => true });
  vm.runInContext(fs.readFileSync('public/demo/editor.js', 'utf8'), context);
  listeners.length = 0;
  for (const file of ['zip-lite', 'xml-lite', 'xlsx-lite', 'hwpx-lite', 'csv', 'org-settings', 'work-rules', 'holidays', 'help', 'assist', 'attach', 'leave', 'modules', 'approval-lines', 'operations', 'accounting', 'ledgers', 'treasury', 'hr-advanced', 'payroll', 'people', 'calendar', 'letters', 'board', 'admin-settings',
    'migration', 'backup', 'server-backup', 'document-shares', 'delegations', 'metric-links', 'audit-chain', 'invite-link', 'documents', 'work-home', 'news', 'office']) {
    vm.runInContext(fs.readFileSync(`public/office/${file}.js`, 'utf8').replace(/\nload\(\);\s*$/, ''), context, { filename: file });
  }
  const settings = { ...defaultSettings(), ...overrides.settings };
  context.fixture = { role: 'manager', user: { id: 'head', name: '김하늘' }, organization: { id: org, name: '햇살기관' },
    members: [['head', '김하늘', 'manager'], ['chief', '이바다', 'manager'], ['boss', '박구름', 'admin'], ['worker', '최나무', 'staff']].map(([user_id, name, role]) => ({ user_id, name, role })),
    documents: [], drafts: [], invitations: [], audit: [], adminSettings: { departments: [], memberDepartments: [], templates: [] },
    modules: { projects: [], budgets: [], metrics: [], expenses: [], changes: [], hr: [], attendance: [], metricReviews: [], accounting: [], hrAdvanced: { balances: [], corrections: [], monthly: [] } },
    ...overrides.data, orgSettings: { settings, version: 1, theme: null, logo: '', titles: overrides.titles ?? [] } };
  const run = code => vm.runInContext(code, context);
  run(`org='org';data=fixture`);
  return { run, context, listeners, section: tab => { run(`tab=${JSON.stringify(tab)};render()`); return elements.section.innerHTML; } };
}
const approval = (headUserId, selfFinal, defaultChain = []) => ({ approval: { headUserId, selfFinal, defaultChain } });

test('adminTemplateUsable agrees with the server chain', () => {
  for (const user of ['head', 'chief', 'worker']) for (const own of [true, false]) for (const chain of [['head'], ['chief', 'head'], ['head', 'chief']]) {
    const s = screen({ settings: approval('head', own), data: { user: { id: user, name: user } } });
    const template = JSON.stringify({ approvers: chain, allowedRoles: [], departmentId: '' });
    const expected = templateChainFor(chain, user, own && user === 'head');
    assert.deepEqual([...s.run(`adminTemplateChain(${template})`)], expected);
    assert.equal(s.run(`adminTemplateUsable(${template})`), expected.length > 0);
  }
});

test('approverFields fills the default chain and explains a missing approver', () => {
  const picked = html => [...html.matchAll(/<option value="([^"]+)" selected>/g)].map(x => x[1]);
  let html = screen({ settings: approval('', false, ['chief', 'boss']) }).run('approverFields()');
  assert.deepEqual(picked(html), ['chief', 'boss']);
  html = screen().run('approverFields()');
  assert.deepEqual(picked(html), []);
  assert.match(html, /name="approver2"/);
  const alone = role => ({ role, members: [{ user_id: 'head', name: '김<b>', role }] });
  html = screen({ settings: approval('head', true), data: alone('admin') }).run('approverFields()');
  assert.deepEqual(picked(html), ['head']);
  assert.doesNotMatch(html, /approver2|<b>/);
  html = screen({ data: alone('admin') }).run('approverFields()');
  assert.match(html, /기관장을 지정하면 혼자서도/);
  assert.match(html, /data-tab="settings" data-org-start="approval">기관 설정 열기/);
  html = screen({ data: alone('staff') }).run('approverFields()');
  assert.match(html, /관리자에게 알려 주세요/);
  assert.doesNotMatch(html, /data-tab="settings"/);
});

test('leave buttons follow the working hours of the organization', () => {
  const s = screen(), times = part => JSON.parse(s.run(`JSON.stringify(leaveTimes('${part}'))`));
  assert.deepEqual(times('am'), { start: '09:00', end: '13:00', breakMinutes: 0 });
  assert.deepEqual(times('pm'), { start: '14:00', end: '18:00', breakMinutes: 0 });
  assert.deepEqual(times('full'), { start: '09:00', end: '18:00', breakMinutes: 60 });
  const early = screen({ settings: { workHours: { start: '08:30', end: '17:30', breakMinutes: 30 } } });
  assert.equal(early.run(`leaveTimes('am').end`), '12:45');
  assert.match(early.section('hr'), /name="start" type="time" value="17:30"[^]*name="end" type="time" value="19:30"/);
  assert.doesNotMatch(early.section('hr'), /data-leave-part/);
  early.run(`hrType='leave'`);
  // 교대 근무자는 기관 시간으로 채운 종일 휴가를 모르고 올리지 않게 시간 칸을 늘 보인다.
  const shift = screen({ settings: { shiftWorkers: ['head'] } });
  shift.run(`hrType='leave'`);
  assert.doesNotMatch(shift.section('hr'), /data-leave-part|<label hidden>/);
  assert.match(shift.section('hr'), /그날 근무표의 시작과 종료 시각/);
  assert.match(early.section('hr'), /<label hidden>시작 시각/);
  assert.match(early.section('hr'), /data-leave-part="am"[^]*value="08:30"[^]*value="17:30"[^]*value="30"/);
  const form = { dataset: { leaveCustom: '1' }, elements: { start: {}, end: {}, breakMinutes: { value: 45, dataset: { edited: '1' } } } };
  const button = { form, dataset: { leavePart: 'pm' }, closest: () => button };
  for (const [type, fn] of early.listeners) if (type === 'click') fn({ target: button });
  assert.deepEqual([form.elements.start.value, form.elements.end.value, form.elements.breakMinutes.value], ['13:15', '17:30', 0]);
  assert.equal(form.elements.breakMinutes.dataset.edited, undefined);
  early.context.leaveForm = form;
  assert.equal(early.run('leavePart(leaveForm)'), 'pm');
  form.elements.end.value = '16:00';
  assert.equal(early.run('leavePart(leaveForm)'), 'custom', '정해진 시간이 아니면 시간 칸을 보인다');
});

test('only yesterday’s open record asks for a clock-out; older ones become a correction to file', () => {
  const day = n => new Date(Date.now() + 32400000 + n * 864e5).toISOString().slice(0, 10), rec = (n, out = null) => ({ user_id: 'head', work_date: day(n), check_in: new Date(Date.now() + n * 864e5).toISOString(), check_out: out });
  const see = (attendance, corrections = []) => { const s = screen({ data: { modules: { projects: [], budgets: [], metrics: [], expenses: [], changes: [], hr: [], attendance, metricReviews: [], accounting: [], hrAdvanced: { balances: [], corrections, monthly: [] } } } });
    return s.run("clockButtons().replace(/<[^>]*data-leave-open[^>]*>/g,'+').replace(/<[^>]+>/g,'|')+'#'+clockTodos().length").replace(/[0-9]+월.[0-9]+일/g, '그날'); };
  const ago = hours => ({ ...rec(-1), check_in: new Date(Date.now() - hours * 36e5).toISOString() });
  assert.equal(see([ago(8)]), '|퇴근하기|#0', '밤샘 근무 중');
  const fix = status => [{ user_id: 'head', work_date: day(-1), status, applied_at: null }];
  assert.equal(see([]), '|출근하기|#0');
  assert.equal(see([rec(0)]), '|퇴근하기|#0');
  assert.equal(see([rec(-1)]), '+오늘 출근하기||그날 근무 퇴근하기|#0');
  assert.equal(see([rec(-1)], fix('pending')), '+출근하기|#0');
  assert.equal(see([rec(-1)], fix('rejected')), '+오늘 출근하기||그날 근무 퇴근하기|#0');
  assert.equal(see([rec(-9)]), '+출근하기|#1');
  assert.equal(see([rec(0), rec(-1)]), '|퇴근하기|#1');
  assert.equal(see([rec(0, 'x'), rec(-1), rec(-9)]), '#2');
});

test('a switched-off menu keeps its records but offers no new work', () => {
  const y = new Date().getFullYear(), modules = { projects: [{ id: 'p', year: y, code: 'S', name: '사업', owner_id: 'head' }],
    budgets: [{ id: 'b', project_id: 'p', account: '급식비', fund: '보조금', original: 10, current: 10, reserved: 0, spent: 0, version: 1 }],
    metrics: [{ id: 'm', project_id: 'p', name: '인원', unit: '명', plan: Array(12).fill(1), actual: Array(12).fill(1), version: 1 }],
    expenses: [], changes: [], hr: [], attendance: [{ user_id: 'head', work_date: new Date(Date.now() + 32400000).toISOString().slice(0, 10), check_in: new Date().toISOString(), check_out: null }], metricReviews: [], accounting: [], hrAdvanced: { balances: [], corrections: [], monthly: [] } };
  const off = { budget: false, accounting: false, performance: false, hr: false }, on = { budget: true, accounting: true, performance: true, hr: true };
  const forms = { erp: /data-action="(project_create|year_copy)"/, budget: /data-action="(budget_|expense_submit)|data-migration-open/,
    performance: /data-action="metric_/, accounting: /data-action="(expense|income)_resolve"/ };
  const closed = screen({ settings: { modules: off }, data: { role: 'admin', modules } });
  const open = screen({ settings: { modules: on }, data: { role: 'admin', modules } });
  for (const [tab, pattern] of Object.entries(forms)) {
    assert.match(open.section(tab), pattern, tab);
    assert.doesNotMatch(open.section(tab), /쓰지 않는 메뉴/);
    assert.doesNotMatch(closed.section(tab), pattern, tab);
    assert.match(closed.section(tab), /남은 일만 처리할 수 있습니다/, tab);
  }
  const hr = closed.section('hr');
  assert.doesNotMatch(hr, /data-action="hr_submit"|attendance_in/);
  assert.match(hr, /남은 일만 처리할 수 있습니다/);
  assert.match(hr, /attendance_out/);
});

test('accounting report, its CSV and the ledger CSV print the organization number format', () => {
  const s = screen({ settings: { docNumber: { prefix: '행복', style: 'ho', digits: 1 } } });
  const row = { entry_date: '2026-01-02', registration_number: '2026-000012', doc_id: 'd', title: '제목', project_code: 'S', project_name: '사업',
    fund: '보조금', account: '급식비', party: '거래처', debit: '차', credit: '대', amount: '10', actor: '김하늘' };
  s.context.report = { start: '', end: '', generated_at: time, ledger: [row, { ...row, registration_number: null }], months: [], groups: [], accounts: [], legacy: { count: 0 }, total: {} };
  const number = s.run(`docNo('2026-000012')`);
  assert.match(number, /^행복.제2026-12호$/);
  const csv = s.run(`accReportCsv(report,'ledger')`);
  assert.ok(csv.includes(`"${number.replace('\u00a0',' ')}"`));
  assert.doesNotMatch(csv, /2026-000012|null|undefined/);
  s.run(`var shown={querySelectorAll:()=>[]};accReportSnapshots.set(shown,{snapshot:report,page:0});accRenderReport(shown)`);
  assert.ok(s.run('shown.innerHTML').includes(number));
  assert.match(s.run('shown.innerHTML'), /미부여/);
  s.run(`var saved;Blob=class{constructor(p){saved=p[0]}};URL={createObjectURL:()=>'',revokeObjectURL(){}};document.createElement=()=>({click(){}});
    accDownload([report.ledger[0]])`);
  assert.ok(s.run('saved').includes(`"${number.replace('\u00a0',' ')}"`));
});

test('member rows show the title, offer admin rights and drop unused departments', () => {
  const s = screen({ settings: { positions: ['관장', '<b>국장'] }, titles: [{ user_id: 'chief', title: '<b>국장' }], data: { role: 'admin', user: { id: 'boss', name: '박구름' } } });
  const html = s.run(`var box={};renderAdminSettings(box);box.innerHTML`);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /부서를 쓰지 않습니다/);
  assert.doesNotMatch(html, /부서 미배정/);
  assert.match(html, /data-action="member_title_save"[^]*name="expectedTitle" value="&lt;b&gt;국장"/);
  assert.match(html, /data-admin-grant="chief"/);
  assert.doesNotMatch(html, /data-admin-(grant|release)="boss"/);
  const other = s.run(`data.user={id:'head',name:'김하늘'};data.members[0].role='admin';renderAdminSettings(box);box.innerHTML`);
  assert.match(other, /data-admin-release="boss"/);
  assert.doesNotMatch(other, /data-admin-(grant|release)="head"/);

  s.run(`var sent=[],asked=[];action=b=>sent.push(b);confirm=x=>{asked.push(x);return asked.length>1}`);
  const click = (dataset, role) => { const button = { dataset, closest: q => q === 'button' ? button
    : q === '[data-admin-release-box]' ? { querySelector: () => ({ value: role }) } : null };
    for (const [type, fn] of s.listeners) if (type === 'click') fn({ target: button }); };
  click({ adminGrant: 'chief' });
  assert.equal(s.run('sent.length'), 0, 'cancelling the question sends nothing');
  assert.equal(s.run('asked[0]'), '이바다님을 관리자로 지정합니다. 관리자는 모든 문서와 설정을 볼 수 있습니다.');
  click({ adminGrant: 'chief' });
  click({ adminRelease: 'boss' }, 'finance');
  assert.deepEqual(JSON.parse(s.run('JSON.stringify(sent)')), [{ action: 'admin_grant', userId: 'chief', expectedRole: 'manager' },
    { action: 'admin_release', userId: 'boss', role: 'finance' }]);
});
