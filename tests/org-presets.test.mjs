import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { openDatabase, officeAdapter } from '../selfhost/database.mjs';
import { adminSettingsAction } from '../lib/admin-settings.mjs';
import { orgSettingsAction, loadOrgSettings } from '../lib/org-settings.mjs';
import { presets, parseSettingsFile, orgPresetAction } from '../lib/org-presets.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const required = (x, n, label) => { if (typeof x !== 'string' || !x.trim() || x.trim().length > n) fail(400, label + '을(를) 확인해 주세요.'); return x.trim(); };
const result = (data, status = 200) => Response.json(data, { status });

function server() {
  const sql = openDatabase(':memory:'), db = officeAdapter(sql);
  const q = (s, ...a) => db.prepare(s).bind(...a);
  const all = async (s, ...a) => (await q(s, ...a).all()).results;
  const one = async (s, ...a) => await q(s, ...a).first();
  const now = () => new Date().toISOString(), uuid = () => crypto.randomUUID();
  function addOrg(org, name, members) {
    sql.prepare('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)').run(org, name, now());
    for (const [id, role, person = id] of members) {
      sql.prepare('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)').run(org, id, id + '@example.org', person, role);
    }
  }
  async function ctxFor(org, id) {
    const m = await one('SELECT * FROM members WHERE org_id=? AND user_id=?', org, id);
    const user = { id, email: id + '@example.org', name: id };
    const log = (o, action, documentId = null, detail = '') => q('INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) VALUES(?,?,?,?,?,?,?)', uuid(), o, id, documentId, action, detail, now());
    const validateApprovers = async chain => { if (chain.includes(id)) fail(400, '본인 제외'); return chain; };
    return { q, one, all, db, org, m, user, now, uuid, log, fail, required, result, validateApprovers };
  }
  async function call(org, id, body, status = 200, action = orgPresetAction) {
    let response;
    try {
      response = await action(body, await ctxFor(org, id));
    } catch (error) {
      if (!error.status) throw error;
      assert.equal(error.status, status, error.message);
      return { error: error.message };
    }
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const count = (table, org) => sql.prepare('SELECT count(*) n FROM ' + table + ' WHERE org_id=?').get(org).n;
  const templates = org => sql.prepare('SELECT id,name,body,approvers FROM approval_templates WHERE org_id=? ORDER BY name').all(org)
    .map(t => ({ ...t, approvers: JSON.parse(t.approvers) }));
  const settings = async org => (await loadOrgSettings({ one, all, org }));
  const save = async (org, id, section, value) => call(org, id,
    { action: 'org_settings_save', section, value, version: (await settings(org)).version }, 200, orgSettingsAction);
  return { sql, one, all, addOrg, call, count, templates, settings, save };
}

const all3 = ['settings', 'departments', 'templates'];
const applyBody = (source, extra = {}) => ({ action: 'org_settings_import_apply', parts: all3, slotMap: {}, version: 0, ...source, ...extra });
const goodFile = () => structuredClone(presets[0].file);

test('세 묶음은 형식 검사와 양식 등록 검증을 모두 통과한다', async () => {
  assert.deepEqual(presets.map(p => p.id), ['small-day', 'residential', 'center']);
  for (const [i, preset] of presets.entries()) {
    parseSettingsFile(preset.file, fail);
    const s = server(), org = 'o' + i;
    s.addOrg(org, '시설', [['boss', 'admin'], ['lead', 'manager']]);
    const out = await s.call(org, 'boss', applyBody({ presetId: preset.id }));
    assert.deepEqual(out.skipped, []);
    assert.equal(out.applied.templates.length, preset.file.templates.length);
    const { settings } = await s.settings(org);
    assert.equal(settings.facilityType, preset.id);
    assert.equal(settings.approval.headUserId, 'boss');
    assert.equal(settings.approval.selfFinal, preset.id !== 'center');
    assert.equal(settings.modules.budget, preset.id === 'center');
    assert.deepEqual(settings.docNumber, { prefix: '', style: 'plain', digits: 6 });
    assert.deepEqual(settings.shifts.map(x => x.name), preset.id === 'residential' ? ['주간', '야간'] : []);
  }
});

test('근무조는 이름이 같으면 두고, 번호가 겹치면 새 번호로 더한다', async () => {
  const s = server(); s.addOrg('o', '시설', [['boss', 'admin']]);
  const shift = (id, name) => ({ id, name, start: '10:00', end: '19:00', breakMinutes: 60 });
  const leaveRule = { basis: 'hire', extraDays: 2 }, workLimit = { on: false, hours: 40, warnHours: 2 };
  await s.save('o', 'boss', 'shifts', [shift('day', '낮'), shift('x', '야간')]);
  await s.save('o', 'boss', 'leaveRule', leaveRule); await s.save('o', 'boss', 'workLimit', workLimit);
  await s.call('o', 'boss', applyBody({ presetId: 'residential', version: (await s.settings('o')).version }));
  const { settings } = await s.settings('o');
  assert.deepEqual(settings.shifts.map(x => [x.id, x.name, x.start]), [['day', '낮', '10:00'], ['x', '야간', '10:00'], ['day-2', '주간', '09:00']]);
  assert.deepEqual([settings.leaveRule, settings.workLimit], [leaveRule, workLimit]);
  const file = await s.call('o', 'boss', { action: 'org_settings_export', label: '규칙', templateIds: [] });
  assert.deepEqual([file.settings.shifts.length, file.settings.workLimit], [3, workLimit]);
  assert.equal(['memberHours', 'holidays', 'leaveRule', 'shiftWorkers'].some(k => k in file.settings), false);
});

test('관리자가 아니면 네 액션 모두 403, 모르는 액션은 넘긴다', async () => {
  const s = server();
  s.addOrg('o', '시설', [['boss', 'admin'], ['lead', 'manager'], ['fin', 'finance'], ['emp', 'staff']]);
  for (const id of ['lead', 'fin', 'emp']) {
    for (const action of ['org_preset_list', 'org_settings_export', 'org_settings_import_preview', 'org_settings_import_apply']) {
      await s.call('o', id, { action, presetId: 'small-day', label: '이름', parts: all3, version: 0 }, 403);
    }
  }
  assert.equal(await orgPresetAction({ action: 'org_settings_save' }, {}), null);
  const list = await s.call('o', 'boss', { action: 'org_preset_list' });
  assert.equal(list.length, 3);
  assert.ok(list[0].templateNames.includes('물품 구입 요청서') && list[0].summary && list[0].modules.hr);
});

test('내보낸 파일에는 기관과 사람 정보가 없고, 다른 기관에서 재현된다', async () => {
  const s = server();
  s.addOrg('org-secret-id', '비밀기관이름', [['uid-boss', 'admin', '홍가상'], ['uid-lead', 'manager', '김가상'], ['uid-fin', 'finance', '이가상']]);
  const a = 'org-secret-id';
  await s.save(a, 'uid-boss', 'display', { color: '#1f4b7a' });
  await s.save(a, 'uid-boss', 'docNumber', { prefix: '앞머리X', style: 'ho', digits: 3 });
  await s.save(a, 'uid-boss', 'positions', [{ name: '원장' }, { name: '팀장' }]);
  await s.save(a, 'uid-boss', 'workHours', { start: '08:30', end: '17:30', breakMinutes: 30 });
  await s.save(a, 'uid-boss', 'approval', { headUserId: 'uid-lead', selfFinal: true, defaultChain: ['uid-fin', 'uid-lead'] });
  await s.call(a, 'uid-boss', { action: 'admin_department_create', name: '지원팀' }, 201, adminSettingsAction);
  const dept = (await s.one('SELECT id FROM departments WHERE org_id=?', a)).id;
  await s.call(a, 'uid-boss', {
    action: 'admin_template_create', name: '맞춤 신청서', kind: '일반 기안', title: '맞춤 신청', body: '내용을 적습니다.',
    fields: [{ label: '구분', type: 'select', required: true, options: ['가', '나'] }], allowedRoles: ['staff'], departmentId: dept,
    approvers: ['uid-fin', 'uid-boss', 'uid-lead'],
  }, 201, adminSettingsAction);
  const id = s.templates(a)[0].id;
  const file = await s.call(a, 'uid-boss', { action: 'org_settings_export', label: '우리 설정', templateIds: [id], includeDepartments: true });
  const text = JSON.stringify(file);
  for (const secret of ['비밀기관이름', 'org-secret-id', '홍가상', '김가상', '이가상', 'uid-', '@example.org', '#1f4b7a', '앞머리X', dept, id]) {
    assert.ok(!text.includes(secret), secret);
  }
  // 기관장(결재 관리자)과 관리자는 head 하나로 합친다.
  assert.deepEqual(file.templates[0].approverSlots, ['finance', 'head']);
  assert.equal(s.sql.prepare("SELECT count(*) n FROM audit WHERE action='설정 파일 내보내기'").get().n, 1);
  await s.call(a, 'uid-boss', { action: 'org_settings_export', label: '우리 설정', templateIds: ['없음'] }, 404);

  s.addOrg('b', '받는 기관', [['chief', 'admin'], ['money', 'finance']]);
  await s.call('b', 'chief', applyBody({ file }));
  const { settings } = await s.settings('b');
  assert.deepEqual(settings.positions, ['원장', '팀장']);
  assert.deepEqual(settings.workHours, { start: '08:30', end: '17:30', breakMinutes: 30 });
  assert.deepEqual(settings.docNumber, { prefix: '', style: 'ho', digits: 3 });
  assert.equal(settings.color, '');
  assert.deepEqual(settings.approval, { headUserId: 'chief', selfFinal: true, defaultChain: [] });
  const [copied] = s.templates('b');
  assert.deepEqual(copied.approvers, ['money', 'chief']);
  assert.match(copied.body, /구분/);
  assert.match(copied.body, /"departmentId":""/);
  assert.equal(s.count('departments', 'b'), 1);
});

test('혼자인 관리자에게 center를 적용하면 manager 자리를 뺀다', async () => {
  const s = server();
  s.addOrg('o', '시설', [['boss', 'admin']]);
  await s.call('o', 'boss', applyBody({ presetId: 'center' }));
  assert.equal(s.templates('o').length, 4);
  for (const t of s.templates('o')) assert.deepEqual(t.approvers, ['boss']);
});

test('후보가 둘이면 미리보기가 둘을 돌려주고, 고르지 않으면 그 양식만 건너뛴다', async () => {
  const s = server();
  s.addOrg('o', '시설', [['boss', 'admin'], ['m1', 'manager'], ['m2', 'manager']]);
  const preview = await s.call('o', 'boss', { action: 'org_settings_import_preview', presetId: 'center' });
  const manager = preview.slots.find(x => x.slot === 'manager');
  assert.deepEqual(manager.candidates.sort(), ['m1', 'm2']);
  assert.equal(manager.chosen, '');
  assert.equal(preview.templates.add.length, 4);
  const out = await s.call('o', 'boss', applyBody({ presetId: 'center' }));
  assert.equal(out.applied.settings, true);
  assert.deepEqual(out.applied.templates, []);
  assert.ok(out.skipped.length === 4 && out.skipped.every(x => x.reason === '결재자를 정할 수 없습니다.'));
  const again = await s.call('o', 'boss', applyBody({ presetId: 'center' }, { slotMap: { manager: 'm2' }, version: 1 }));
  assert.equal(again.applied.templates.length, 4);
  assert.deepEqual(s.templates('o')[0].approvers, ['m2', 'boss']);
});

test('slotMap의 사람은 서버가 다시 확인한다', async () => {
  const s = server();
  s.addOrg('o', '시설', [['boss', 'admin'], ['emp', 'staff'], ['gone', 'retired']]);
  s.addOrg('x', '다른 시설', [['alien', 'admin']]);
  for (const slotMap of [{ head: 'alien' }, { head: 'emp' }, { head: 'gone' }, { manager: 'emp' }, { boss: 'boss' }, []]) {
    await s.call('o', 'boss', applyBody({ presetId: 'small-day' }, { slotMap }), 400);
  }
  await s.call('o', 'boss', applyBody({ presetId: '없음' }), 400);
  await s.call('o', 'boss', applyBody({ presetId: 'small-day' }, { parts: [] }), 400);
  await s.call('o', 'boss', applyBody({ presetId: 'small-day' }, { version: 3 }), 409);
  assert.equal(s.count('approval_templates', 'o'), 0);
});

test('두 번 적용하면 두 번째는 모두 건너뛰고, 활동 기록은 적용마다 1건', async () => {
  const s = server();
  s.addOrg('o', '시설', [['boss', 'admin']]);
  const file = goodFile();
  file.departments = ['운영지원팀'];
  await s.call('o', 'boss', applyBody({ file }));
  // 적용 1건 + 부서 1건 + 양식 4건
  assert.equal(s.count('audit', 'o'), 6);
  const second = await s.call('o', 'boss', applyBody({ file }, { version: 1 }));
  assert.deepEqual(second.applied.departments, []);
  assert.deepEqual(second.applied.templates, []);
  assert.equal(second.skipped.length, 5);
  assert.equal(s.count('audit', 'o'), 7);
  assert.equal(s.count('approval_templates', 'o'), 4);
  assert.deepEqual((await s.settings('o')).settings.positions, ['시설장', '사회복지사', '직원']);
  assert.equal(s.sql.prepare("SELECT count(*) n FROM audit WHERE action='설정 파일 가져오기' AND detail='소규모 이용시설'").get().n, 2);
});

test('양식만 적용하면 설정은 그대로다', async () => {
  const s = server();
  s.addOrg('o', '시설', [['boss', 'admin']]);
  const out = await s.call('o', 'boss', applyBody({ presetId: 'small-day' }, { parts: ['templates'] }));
  assert.equal(out.applied.settings, false);
  assert.equal((await s.settings('o')).version, 0);
  assert.equal(s.count('approval_templates', 'o'), 4);
  assert.equal(s.sql.prepare("SELECT count(*) n FROM audit WHERE action='설정 묶음 적용'").get().n, 1);
});

test('미리보기는 DB를 바꾸지 않는다', async () => {
  const s = server();
  s.addOrg('o', '시설', [['boss', 'admin']]);
  const out = await s.call('o', 'boss', { action: 'org_settings_import_preview', file: goodFile() });
  assert.ok(out.changes.some(c => c.key === 'approval.headUserId' && c.after === 'boss'));
  assert.ok(out.changes.some(c => c.key === 'modules'));
  for (const table of ['org_settings', 'approval_templates', 'departments', 'audit']) assert.equal(s.count(table, 'o'), 0);
});

test('잘못된 파일은 400으로 거부한다', () => {
  const broken = [
    f => { f.extra = 1; },
    f => { f.formatVersion = 2; },
    f => { f.settings.color = '#000000'; },
    f => { f.settings.docNumber = { prefix: '행복' }; },
    f => { f.settings.approval = { selfFinal: true, headUserId: 'x' }; },
    f => { f.settings.modules = { ...f.settings.modules, admin: true }; },
    f => { f.facilityType = 'school'; },
    f => { f.templates = Array(13).fill(f.templates[0]); },
    f => { f.departments = Array(21).fill('팀'); },
    f => { f.templates[0].approverSlots = ['hed']; },
    f => { f.templates[0].approverSlots = []; },
    f => { f.templates[0].departmentId = 'd'; },
    f => { f.templates[0].fields[0].id = 'f1'; },
    f => { f.templates[0].kind = '지출품의'; },
    f => { f.label = '가'.repeat(61); },
    f => { f.templates = Array(8).fill({ ...f.templates[0], body: '가'.repeat(19000) }); },
  ];
  for (const [i, breakIt] of broken.entries()) {
    const file = goodFile();
    breakIt(file);
    assert.throws(() => parseSettingsFile(file, fail), e => e.status === 400, '사례 ' + i);
  }
  for (const input of [null, [], 'x', {}]) assert.throws(() => parseSettingsFile(input, fail), e => e.status === 400);
  assert.throws(() => parseSettingsFile(JSON.parse('{"format":"bokjion-office-settings","formatVersion":1,"__proto__":{},"label":"a"}'), fail), e => e.status === 400);
});

// sanitize가 쓰는 만큼만 흉내 낸 HTML 파서.
function fakeDocument() {
  const parse = html => {
    const root = { childNodes: [] }, stack = [root];
    for (const [token, close, tag, attrs] of String(html).matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|[^<]+|</gi)) {
      if (!tag) { stack.at(-1).childNodes.push({ nodeType: 3, nodeValue: token }); continue; }
      if (close) { if (stack.length > 1) stack.pop(); continue; }
      const node = { nodeType: 1, tagName: tag.toUpperCase(), childNodes: [], style: {}, getAttribute: key => attrs.match(new RegExp(key + '="([^"]*)"'))?.[1] ?? null };
      stack.at(-1).childNodes.push(node);
      if (!['br', 'hr', 'img'].includes(tag)) stack.push(node);
    }
    return root;
  };
  return { addEventListener() {}, createElement: () => ({ set innerHTML(html) { this.content = parse(html); } }) };
}

test('가져온 양식의 스크립트는 문서 화면에 실행 가능한 형태로 남지 않는다', async () => {
  const s = server();
  s.addOrg('o', '시설', [['boss', 'admin'], ['emp', 'staff']]);
  const evil = '<p>안내<img src="x" onerror="alert(1)"></p><script>alert(2)</script><p onclick="alert(3)">끝</p>';
  const file = goodFile();
  file.settings = {};
  file.templates = ['DWDOC1:' + evil, evil].map((body, i) => ({ name: '양식' + i, kind: '일반 기안', title: '제목', body, fields: [], allowedRoles: [], approverSlots: ['head'] }));
  await s.call('o', 'boss', applyBody({ file }));
  const context = vm.createContext({ document: fakeDocument(), window: {} });
  vm.runInContext(fs.readFileSync('public/demo/editor.js', 'utf8') + ';globalThis.editor=DawithEditor', context);
  for (const t of s.templates('o')) {
    await s.call('o', 'emp', { action: 'admin_template_submit', templateId: t.id, version: 1, title: '제목', body: t.body }, 201, adminSettingsAction);
  }
  const bodies = s.sql.prepare('SELECT body FROM documents').all();
  assert.equal(bodies.length, 2);
  for (const { body } of bodies) {
    const html = context.editor.bodyHtml(body);
    assert.match(html, /안내/);
    assert.doesNotMatch(html, /<script|<img|<[^>]*\son\w+=/i);
  }
});

function screen(extra = {}) {
  const context = vm.createContext({
    esc: x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]),
    data: { members: [{ user_id: 'boss', name: '<b>원장</b>' }], adminSettings: { templates: [{ id: 't"1', name: '<i>양식</i>' }] } },
    org: 'o', busy: false, say() {}, load: async () => {}, document: { querySelectorAll: () => [] }, ...extra,
  });
  vm.runInContext(fs.readFileSync('public/office/org-presets.js', 'utf8'), context);
  return context;
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('화면: 패널마다 주 버튼은 하나, 입력에는 라벨, 문자열은 이스케이프', async () => {
  const list = [{ id: 'small-day', label: '<소규모>', summary: '요약', templateNames: ['<u>양식</u>'], modules: { hr: true } }];
  const context = screen({ api: async () => list });
  const box = {};
  context.renderPresetPanel(box);
  await settle();
  const panels = box.innerHTML.split('<section').slice(1);
  assert.equal(panels.length, 3);
  assert.deepEqual(panels.map(p => p.split('class="primary"').length - 1), [0, 1, 1]);
  for (const input of box.innerHTML.matchAll(/<input[^>]*>/g)) {
    const before = box.innerHTML.slice(0, input.index);
    assert.ok(before.lastIndexOf('<label') > before.lastIndexOf('</label>'), input[0]);
  }
  assert.match(box.innerHTML, /&lt;i&gt;양식/);
  assert.doesNotMatch(box.innerHTML, /<i>|style=/);
  const picker = context.presetPickerHtml();
  assert.match(picker, /&lt;소규모&gt;/);
  assert.match(picker, /data-preset-open="small-day"/);
  const preview = vm.runInContext('presetUi', context).previewHtml({
    changes: [{ key: 'approval.headUserId', before: '', after: 'boss' }, { key: 'positions', before: [], after: ['<팀장>'] }],
    departments: { add: ['<팀>'], skip: ['지원팀'] }, templates: { add: [], skip: [{ name: '<x>', reason: '이유' }] },
    slots: [{ slot: 'manager', candidates: ['boss', 'b'], chosen: '' }, { slot: 'finance', candidates: [], chosen: '' }],
  });
  assert.match(preview, /&lt;b&gt;원장/); assert.doesNotMatch(preview, /name="menus"/);
  const closing = vm.runInContext('presetUi', context).previewHtml({ changes: [{ key: 'modules', before: { budget: true, accounting: true, performance: true, hr: true }, after: { budget: false, accounting: false, performance: false, hr: true } }],
    departments: { add: [], skip: [] }, templates: { add: [], skip: [] }, slots: [] });
  assert.match(closing, /value="keep" checked/); assert.match(closing, /예산·지출, 회계, 사업 실적 메뉴를 숨깁니다/);
  assert.match(preview, /&lt;팀장&gt;/);
  assert.match(preview, /<select name="slot_manager">/);
  assert.match(preview, /맡을 직원이 없어/);
  assert.equal(preview.split('class="primary"').length - 1, 1);
  assert.doesNotMatch(preview, /<x>|<팀>/);
});

test('화면: 미리보기와 적용 요청의 모양', async () => {
  const sent = [], messages = [];
  const context = screen({
    say: m => messages.push(m),
    api: async body => {
      sent.push(JSON.parse(JSON.stringify(body)));
      if (body.action === 'org_settings_import_apply') return { applied: { settings: true, departments: [], templates: ['가'] }, skipped: [] };
      return { changes: [], departments: { add: [], skip: [] }, templates: { add: [], skip: [] }, slots: [] };
    },
  });
  const slot = {}, root = { querySelector: () => slot };
  assert.equal(context.presetClick({ dataset: {} }), false);
  assert.equal(context.presetSubmit({ action: 'other' }, {}), false);
  assert.equal(context.presetClick({ dataset: { presetOpen: 'center' }, closest: () => root }), true);
  await settle();
  assert.match(slot.innerHTML, /data-action="preset_apply"/);
  context.presetSubmit({ action: 'preset_apply', part_settings: 'on', part_templates: 'on', slot_head: 'boss', slot_manager: '' }, {});
  await settle();
  assert.deepEqual(sent.at(-1), { action: 'org_settings_import_apply', presetId: 'center', parts: ['settings', 'templates'], slotMap: { head: 'boss' }, version: 0 });
  const form = text => ({ elements: { settingsFile: { files: [{ size: text.length, text: async () => text }] } }, closest: () => root });
  context.presetSubmit({ action: 'preset_file' }, form('{깨짐'));
  await settle();
  assert.equal(messages.at(-1), '설정 파일이 아닙니다.');
  context.presetSubmit({ action: 'preset_file' }, form('{"label":"x"}'));
  await settle();
  assert.deepEqual(sent.at(-1), { action: 'org_settings_import_preview', file: { label: 'x' } });
});
