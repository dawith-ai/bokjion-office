import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backupAction } from '../lib/backup.mjs';
import { memberLifecycleAction } from '../lib/member-lifecycle.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';
import {
  blockedByModules, brandTokens, contrast, defaultSettings, loadOrgSettings, mayApproveOwn,
  normalizeSettings, orgSettingsAction, orgSettingsData, writeOrgSettings,
} from '../lib/org-settings.mjs';

const at = '2026-01-01T00:00:00.000Z';
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const required = (x, n, label) => {
  if (typeof x !== 'string' || !x.trim() || x.trim().length > n) fail(400, label + '을(를) 확인해 주세요.');
  return x.trim();
};
const result = (data, status = 200) => Response.json(data, { status });
const rejects = (promise, status, message) => assert.rejects(promise, error => {
  assert.equal(error.status, status, error.stack);
  if (message) assert.match(error.message, message);
  return true;
});
const positions = (...names) => names.map(name => ({ name }));
const image = (type, ...bytes) => `data:image/${type};base64,` + Buffer.from([...bytes, ...Array(24 - bytes.length).fill(0)]).toString('base64');
const png = image('png', 0x89, 0x50, 0x4e, 0x47), jpeg = image('jpeg', 0xff, 0xd8, 0xff);

function setup(t) {
  const sqlite = openDatabase(':memory:');
  t.after(() => sqlite.close());
  const db = officeAdapter(sqlite);
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  const one = async (sql, ...args) => q(sql, ...args).first();
  const all = async (sql, ...args) => q(sql, ...args).all().results;
  for (const org of ['org', 'other']) q('INSERT INTO organizations VALUES(?,?,?)', org, org + ' 기관', at).run();
  const add = (org, id, role) => q('INSERT INTO members VALUES(?,?,?,?,?)', org, id, id + '@example.org', '이름' + id, role).run();
  for (const [id, role] of [['boss', 'admin'], ['head', 'manager'], ['fin', 'finance'], ['worker', 'staff'], ['gone', 'retired']]) add('org', id, role);
  for (const [id, role] of [['alien', 'admin'], ['alienhead', 'manager']]) add('other', id, role);
  const ctx = async (actor = 'boss', org = 'org') => ({
    q, one, all, db, org, user: { id: actor }, fail, required, result, now: () => at, uuid: () => crypto.randomUUID(),
    m: await one('SELECT * FROM members WHERE org_id=? AND user_id=?', org, actor),
  });
  const run = async (b, actor, org) => (await orgSettingsAction(b, await ctx(actor, org))).json();
  const read = async (actor, org) => orgSettingsData(await ctx(actor, org));
  // 지금 버전으로 한 구역을 저장한다.
  const save = async (section, value) => run({ action: 'org_settings_save', section, value, version: (await loadOrgSettings(await ctx())).version });
  const title = (userId, name, expectedTitle = '') => run({ action: 'member_title_save', userId, title: name, expectedTitle });
  const audits = () => sqlite.prepare('SELECT org_id,actor_id,action,detail FROM audit ORDER BY rowid').all().map(x => ({ ...x }));
  const body = (org = 'org') => sqlite.prepare('SELECT body FROM org_settings WHERE org_id=?').get(org)?.body;
  // 권한 검사를 지난 뒤 쓰기 직전에 다른 요청이 끼어든 상황을 만든다.
  const racing = async (sql, actor) => {
    const base = await ctx(actor);
    return { ...base, db: { batch: statements => { sqlite.exec(sql); return db.batch(statements); } } };
  };
  return { sqlite, q, one, all, ctx, run, read, save, title, audits, body, racing };
}

test('an organization without a row uses the v0.18 defaults', async t => {
  const { read, run, ctx } = setup(t);
  assert.deepEqual(await read('worker'), { settings: defaultSettings(), version: 0, theme: null, logo: null, titles: [] });
  assert.deepEqual(normalizeSettings(defaultSettings(), fail), defaultSettings());
  assert.notEqual(defaultSettings().modules, defaultSettings().modules);
  assert.equal(await orgSettingsAction({ action: 'something_else' }, await ctx()), null);
  await rejects(run({ action: 'org_settings_save', section: '__proto__', value: '', version: 0 }), 400);
});

test('each section saves alone and is read back', async t => {
  const { read, save } = setup(t);
  const cases = [
    ['display', { color: '#17594E' }, 'color', '#17594e'],
    ['modules', { budget: true, accounting: false, performance: false, hr: true }, 'modules'],
    ['positions', positions(' 시설장 ', '팀장'), 'positions', ['시설장', '팀장']],
    ['docNumber', { prefix: '행복', style: 'ho', digits: 3 }, 'docNumber'],
    ['kinds', ['공문'], 'hiddenKinds'],
    ['workHours', { start: '08:30', end: '17:30', breakMinutes: 30 }, 'workHours'],
    ['approval', { headUserId: 'head', selfFinal: true, defaultChain: ['fin', 'head'] }, 'approval'],
  ];
  let expected = defaultSettings(), version = 0;
  for (const [section, value, key, stored = value] of cases) {
    assert.deepEqual(await save(section, value), { ok: true, version: ++version });
    expected = { ...expected, [key]: stored };
    const data = await read('worker');
    assert.deepEqual(data.settings, expected, section);
    assert.equal(data.version, version);
  }
  const { brand, brandDark, tint } = brandTokens('#17594e');
  assert.deepEqual((await read()).theme, { brand, brandDark, tint });
  assert.deepEqual((await read('alien', 'other')).settings, defaultSettings());
});

test('only administrators write, and the statement checks the role again', async t => {
  const { sqlite, run, save, title, audits, body, racing, ctx } = setup(t);
  await save('positions', positions('팀장', '주임'));
  await title('worker', '팀장');
  const requests = [
    { action: 'org_profile_save', name: '새 이름', expectedName: 'org 기관' },
    { action: 'org_settings_save', section: 'display', value: { color: '#17594e' }, version: 1 },
    { action: 'org_logo_save', logo: png, version: 1 },
    { action: 'member_title_save', userId: 'worker', title: '주임', expectedTitle: '팀장' },
    { action: 'member_title_save', userId: 'worker', title: '', expectedTitle: '팀장' },
  ];
  const before = [audits(), body()];
  for (const actor of ['head', 'fin', 'worker']) {
    for (const b of [...requests, { action: 'org_theme_preview', color: '#17594e' }]) await rejects(run(b, actor), 403);
    await rejects(writeOrgSettings(await ctx(actor), { expectedVersion: 1, next: defaultSettings(), action: 'x', detail: '' }), 403);
  }
  for (const b of requests) {
    await rejects(orgSettingsAction(b, await racing("UPDATE members SET role='manager' WHERE user_id='boss'")), 409);
    sqlite.exec("UPDATE members SET role='admin' WHERE user_id='boss'");
  }
  // 행이 아직 없는 기관의 첫 저장도 같은 가드를 지난다.
  sqlite.exec('DELETE FROM org_settings');
  await rejects(orgSettingsAction({ ...requests[1], version: 0 }, await racing("UPDATE members SET role='staff' WHERE user_id='boss'")), 409);
  assert.equal(body(), undefined);
  assert.deepEqual(audits(), before[0]);
  assert.equal(sqlite.prepare("SELECT name FROM organizations WHERE id='org'").get().name, 'org 기관');
  assert.equal(sqlite.prepare("SELECT title FROM member_titles WHERE user_id='worker'").get().title, '팀장');
});

test('people must be active approvers of the same organization', async t => {
  const { run, save, title, read, body, racing } = setup(t);
  await save('positions', positions('팀장'));
  const before = body();
  const approval = (headUserId, defaultChain = []) => ({ headUserId, selfFinal: false, defaultChain });
  for (const id of ['alienhead', 'worker', 'gone', 'nobody']) {
    await rejects(save('approval', approval(id)), 400);
    await rejects(save('approval', approval('', ['head', id])), 400);
  }
  for (const id of ['alienhead', 'nobody']) await rejects(title(id, '팀장'), 400);
  // 확인한 뒤 저장 직전에 결재 권한을 잃은 경우.
  await rejects(orgSettingsAction({ action: 'org_settings_save', section: 'approval', value: approval('head'), version: 1 },
    await racing("UPDATE members SET role='staff' WHERE user_id='head'")), 409);
  assert.equal(body(), before);
  // 다른 기관의 저장은 그 기관에만 남는다.
  await run({ action: 'org_settings_save', section: 'display', value: { color: '#1f4b7a' }, version: 0 }, 'alien', 'other');
  await rejects(run({ action: 'member_title_save', userId: 'alienhead', title: '팀장', expectedTitle: '' }, 'alien', 'other'), 400);
  assert.equal(body(), before);
  assert.equal((await read()).settings.color, '');
  assert.deepEqual((await read('alien', 'other')).titles, []);
});

test('version conflicts are refused', async t => {
  const { run, save, body, racing, audits, title } = setup(t);
  const color = (value, version) => ({ action: 'org_settings_save', section: 'display', value: { color: value }, version });
  assert.equal((await run(color('#17594e', 0))).version, 1);
  await rejects(run(color('#1f4b7a', 0)), 409, /새로고침/);
  assert.equal((await run(color('#1f4b7a', 1))).version, 2);
  for (const version of [1, 3]) {
    await rejects(run(color('#6a2f5f', version)), 409);
    await rejects(run({ action: 'org_logo_save', logo: png, version }), 409);
  }
  for (const version of [-1, 1.5, '2', undefined]) await rejects(run(color('#6a2f5f', version)), 400);
  await rejects(orgSettingsAction(color('#6a2f5f', 2), await racing('UPDATE org_settings SET version=3')), 409);
  assert.equal(JSON.parse(body()).color, '#1f4b7a');
  assert.equal(audits().length, 2);

  await save('positions', positions('팀장', '주임'));
  await title('worker', '팀장');
  await rejects(title('worker', '주임', ''), 409);
  await rejects(title('worker', '', '주임'), 409);
  await rejects(title('worker', '관장', '팀장'), 400);
  // 직위를 지정하는 사이에 그 직위가 목록에서 빠진 경우.
  await rejects(orgSettingsAction({ action: 'member_title_save', userId: 'head', title: '주임', expectedTitle: '' },
    await racing("UPDATE org_settings SET body=json_set(body,'$.positions',json('[\"팀장\"]'))")), 409);
});

test('first save race: a row created meanwhile is not overwritten', async t => {
  const { body, racing } = setup(t);
  const other = JSON.stringify({ ...defaultSettings(), color: '#1f4b7a' });
  await rejects(orgSettingsAction({ action: 'org_settings_save', section: 'display', value: { color: '#17594e' }, version: 0 },
    await racing(`INSERT INTO org_settings VALUES('org','${other}',NULL,NULL,1,'boss','${at}')`)), 409);
  assert.equal(body(), other);
});

test('invalid settings are refused', async t => {
  const { save, title, body, racing } = setup(t);
  const ok = defaultSettings();
  const bad = [
    null, [], {}, { ...ok, extra: 1 }, JSON.parse(JSON.stringify(ok).replace('{', '{"__proto__":{},')), { ...ok, v: 2 }, { ...ok, facilityType: 'hospital' },
    ...['red', '#fff', '#17594g', 1, null].map(color => ({ ...ok, color })),
    ...[{ ...ok.modules, hr: 1 }, { budget: true }, { ...ok.modules, extra: true }, { ...ok.modules, budget: false }].map(modules => ({ ...ok, modules })),
    ...['팀장', Array.from({ length: 13 }, (_, i) => '직위' + i), ['팀장', '팀 장'], ['A팀', 'ａ팀'], [' '], ['가'.repeat(21)], [1]].map(x => ({ ...ok, positions: x })),
    ...[{ prefix: '행-복' }, { prefix: '<b>' }, { prefix: '가'.repeat(13) }, { style: 'x' }, { digits: 0 }, { digits: 7 }, { digits: '3' }].map(x => ({ ...ok, docNumber: { ...ok.docNumber, ...x } })),
    ...[['일반 기안'], ['없는 종류'], ['공문', '공문'], '공문'].map(hiddenKinds => ({ ...ok, hiddenKinds })),
    ...[{ start: '18:00', end: '09:00' }, { start: '9:00' }, { end: '24:00' }, { breakMinutes: 241 }, { breakMinutes: 1.5 }, { end: '10:30' }, { start: '00:00', end: '23:00' }].map(x => ({ ...ok, workHours: { ...ok.workHours, ...x } })),
    ...[{ selfFinal: true }, { selfFinal: 1 }, { headUserId: null }, { defaultChain: ['a', 'a'] }, { defaultChain: ['a', 'b', 'c', 'd', 'e'] }, { defaultChain: [''] }].map(x => ({ ...ok, approval: { ...ok.approval, ...x } })),
  ];
  for (const input of bad) assert.throws(() => normalizeSettings(input, fail), error => error.status === 400, JSON.stringify(input));
  assert.throws(() => normalizeSettings({ ...ok, modules: { ...ok.modules, budget: false } }, fail), /회계는 예산·지출 메뉴와 함께/);

  await rejects(save('nothing', ''), 400);
  for (const value of ['#17594e', {}, { color: 'red' }, { color: '', logo: '' }]) await rejects(save('display', value), 400);
  await rejects(save('positions', ['팀장']), 400);
  await rejects(save('positions', [{ name: '팀장', was: '없던 직위' }]), 400);
  assert.equal(body(), undefined);
  await save('positions', positions('팀장', '주임'));
  await title('worker', '팀장');
  await title('gone', '팀장');
  await rejects(save('positions', positions('주임')), 409, /이 직위를 쓰는 직원이 1명 있습니다/);
  // 쓰고 있는 직위를 지우면서 다른 직위에 그 이름을 물려줄 수도 없다.
  await rejects(save('positions', [{ name: '팀장', was: '주임' }]), 409);
  // 쓰는 사람이 없는지 확인한 뒤에 누군가 지정된 경우.
  await rejects(orgSettingsAction({ action: 'org_settings_save', section: 'positions', value: positions('팀장'), version: 1 },
    await racing("INSERT INTO member_titles VALUES('org','head','주임')")), 409);
  assert.deepEqual(JSON.parse(body()).positions, ['팀장', '주임']);
});

test('renaming positions moves the assigned titles, even when swapped', async t => {
  const { sqlite, run, save, title, read, racing } = setup(t);
  await save('positions', positions('팀장', '주임', '직원'));
  await title('head', '팀장');
  await title('worker', '주임');
  sqlite.exec("INSERT INTO member_titles VALUES('other','alienhead','팀장')");
  const titles = async () => Object.fromEntries((await read()).titles.map(x => [x.user_id, x.title]));
  await save('positions', [{ name: '주임', was: '팀장' }, { name: '팀장', was: '주임' }, { name: '직원', was: '직원' }]);
  assert.deepEqual(await titles(), { head: '주임', worker: '팀장' });
  await save('positions', [{ name: '국장', was: '주임' }, { name: '팀장' }]);
  assert.deepEqual(await titles(), { head: '국장', worker: '팀장' });
  // 저장이 거절되면 직원의 직위도 그대로다.
  await rejects(orgSettingsAction({ action: 'org_settings_save', section: 'positions', value: [{ name: '관장', was: '국장' }, { name: '팀장' }], version: 3 },
    await racing('UPDATE org_settings SET version=9')), 409);
  assert.deepEqual(await titles(), { head: '국장', worker: '팀장' });
  assert.equal(sqlite.prepare("SELECT title FROM member_titles WHERE org_id='other'").get().title, '팀장');
  await run({ action: 'member_title_save', userId: 'worker', title: '', expectedTitle: '팀장' });
  assert.deepEqual(await titles(), { head: '국장' });
});

test('logo: PNG and JPEG only, checked by signature and size', async t => {
  const { run, read, save } = setup(t);
  const logo = (value, version) => run({ action: 'org_logo_save', logo: value, version });
  assert.equal((await logo(png, 0)).version, 1);
  const data = await read('worker');
  assert.equal(data.logo, png);
  assert.deepEqual(data.settings, defaultSettings());
  const head = 'data:image/png;base64,iVBORw0KGgoAAAAA';
  const padded = length => head + 'A'.repeat(length - head.length);
  assert.equal(padded(29998).length % 4, head.length % 4);
  await logo(padded(59998), 1);
  for (const value of [image('svg+xml', 0x3c), image('gif', 0x47, 0x49, 0x46), image('webp', 0x52), image('png', 0xff, 0xd8, 0xff), image('jpeg', 0x89, 0x50, 0x4e, 0x47),
    padded(60001), padded(60002), head + '"><b>', 'data:image/png;base64,', head + '\n', null, undefined]) await rejects(logo(value, 2), 400);
  await logo(jpeg, 2);
  await save('display', { color: '#17594e' });
  assert.equal((await read()).logo, jpeg);
  await logo('', 4);
  const cleared = await read();
  assert.equal(cleared.logo, null);
  assert.equal(cleared.settings.color, '#17594e');
});

test('brand tokens always meet the contrast rules', async t => {
  const { run, audits } = setup(t);
  const holds = hex => {
    const { brand, brandDark, tint } = brandTokens(hex);
    assert.ok(contrast(brand, '#ffffff') >= 4.5 && contrast(brand, '#f4f5f3') >= 4.5
      && contrast(brandDark, '#ffffff') >= 7 && contrast(brandDark, tint) >= 7, hex);
  };
  assert.equal(contrast('#000000', '#ffffff'), 21);
  for (const hex of ['#17594e', '#1f4b7a', '#0f5f6b', '#6a2f5f', '#6b4423', '#33403c', '#4a3d8f', '#4f5a1f']) {
    assert.equal(brandTokens(hex).adjusted, false, hex);
    assert.equal(brandTokens(hex).brand, hex);
    holds(hex);
  }
  for (const hex of ['#ffff00', '#ffffff', '#ff8800', '#00ffff', '#000000']) holds(hex);
  for (let i = 0; i < 500; i++) holds('#' + Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0'));
  assert.equal(brandTokens('#ffff00').adjusted, true);
  assert.equal(brandTokens('#c01818').reddish, true);
  assert.equal(brandTokens('#17594e').reddish, false);
  assert.deepEqual(await run({ action: 'org_theme_preview', color: '#FFFF00' }), brandTokens('#ffff00'));
  for (const color of ['', 'red', undefined]) await rejects(run({ action: 'org_theme_preview', color }), 400);
  assert.equal(audits().length, 0);
});

test('switched-off modules block only new work', () => {
  const settings = (...off) => ({ ...defaultSettings(), modules: Object.fromEntries(['budget', 'accounting', 'performance', 'hr'].map(k => [k, !off.includes(k)])) });
  const migrate = type => [{ action: 'migration_preview', type }, { action: 'migration_commit', type }];
  const act = (...names) => names.map(action => ({ action }));
  const table = [
    [['budget'], [...act('budget_create', 'budget_import', 'budget_change', 'budget_transfer', 'expense_submit'), ...migrate('budgets')]],
    [['accounting'], act('income_resolve')],
    [['performance'], [...act('metric_create', 'metric_save', 'metric_review_submit', 'metric_link_set'), ...migrate('metrics')]],
    [['hr'], [...act('attendance_in', 'hr_submit', 'hr_correction', 'hr_allocate'), ...migrate('leave')]],
    [['budget', 'performance'], [...act('project_create', 'year_copy'), ...migrate('projects')]],
  ];
  const everything = ['budget', 'accounting', 'performance', 'hr'];
  for (const [off, blocked] of table) {
    const others = settings(...everything.filter(k => !off.includes(k)));
    for (const b of blocked) {
      assert.equal(blockedByModules(settings(...off), b), true, JSON.stringify(b));
      assert.equal(blockedByModules(defaultSettings(), b), false);
      if (off.length === 1) assert.equal(blockedByModules(others, b), false, JSON.stringify(b));
      else for (const key of off) assert.equal(blockedByModules(settings(key), b), false);
    }
  }
  for (const b of [{ action: 'hr_submit', type: 'report' }, ...act('expense_resolve', 'approve', 'reject', 'withdraw', 'expense_pay', 'income_receive', 'accounting_report', 'metric_link_list',
    'attendance_out', 'hr_correction_apply', 'hr_mode', 'hr_month_close', 'hr_month_reopen', 'hr_month_summary', 'create_doc', 'constructor', undefined),
  ...migrate('staff'), ...migrate(undefined)]) assert.equal(blockedByModules(settings(...everything), b), false, JSON.stringify(b));
});

test('a retired head loses the stored own-final rule, and the chain is filtered on read', async t => {
  const { ctx, save, read, body } = setup(t);
  await save('approval', { headUserId: 'head', selfFinal: true, defaultChain: ['fin', 'head'] });
  const { settings } = await loadOrgSettings(await ctx());
  assert.equal(mayApproveOwn(settings, 'head'), true);
  assert.equal(mayApproveOwn(settings, 'boss'), false);
  assert.equal(mayApproveOwn(defaultSettings(), ''), false);
  const stored = { headUserId: '', selfFinal: false, defaultChain: ['fin', 'head'] };
  const retired = await memberLifecycleAction({ action: 'member_retire', userId: 'head', expectedRole: 'manager' }, await ctx());
  assert.equal(retired.status, 200);
  assert.deepEqual((await read()).settings.approval, { headUserId: '', selfFinal: false, defaultChain: ['fin'] });
  assert.deepEqual(JSON.parse(body()).approval, stored);
  // 기관장이 퇴직해도 다른 구역은 저장되고, 결재 규칙은 다시 확인한다.
  await save('display', { color: '#17594e' });
  assert.deepEqual(JSON.parse(body()).approval, stored);
  await rejects(save('approval', { headUserId: 'head', selfFinal: true, defaultChain: ['fin', 'head'] }), 400);
});

test('letterhead and seal: checked, admin-only, and hidden from staff', async t => {
  const { run, read, save, body } = setup(t);
  const letterhead = { ...defaultSettings().letterhead, sender: ' 햇살복지관장 ', address: '가상시 1' };
  await save('letterhead', letterhead);
  assert.equal(JSON.parse(body()).letterhead.sender, '햇살복지관장');
  for (const bad of [null, {}, { ...letterhead, extra: '' }, { ...letterhead, phone: 1 }, { ...letterhead, address: '가'.repeat(121) }, { ...letterhead, zip: '1\n2' }])
    await rejects(save('letterhead', bad), 400);
  await run({ action: 'org_seal_save', seal: png, version: 1 });
  await rejects(run({ action: 'org_seal_save', seal: '', version: 2 }, 'head'), 403);
  const [admin, staff] = [await read('boss'), await read('worker')];
  assert.equal(admin.seal, png);
  assert.equal('seal' in staff, false);
});

test('a head who loses approval rights does not get own-final back on return', async t => {
  const { ctx, q, save, body, sqlite } = setup(t);
  await save('approval', { headUserId: 'head', selfFinal: true, defaultChain: ['head', 'fin'] });
  await q("UPDATE members SET role='finance' WHERE user_id='head'").run();
  const { clearLostHead } = await import('../lib/org-settings.mjs');
  await clearLostHead(q, 'org', 'head').run();
  assert.equal(JSON.parse(body()).approval.headUserId, 'head');
  await q("UPDATE members SET role='retired' WHERE user_id='head'").run();
  await clearLostHead(q, 'org', 'head').run();
  await q("UPDATE members SET role='manager' WHERE user_id='head'").run();
  assert.deepEqual(JSON.parse(body()).approval, { headUserId: '', selfFinal: false, defaultChain: ['head', 'fin'] });
  assert.deepEqual((await loadOrgSettings(await ctx())).settings.approval.selfFinal, false);
  sqlite.exec("UPDATE org_settings SET body='{broken'");
  await clearLostHead(q, 'org', 'fin').run();
});

test('settings saved before a new section existed keep their other values', async t => {
  const { sqlite, ctx, save } = setup(t);
  await save('display', { color: '#17594e' });
  sqlite.exec("UPDATE org_settings SET body=json_remove(json_set(body,'$.modules.performance',json('false')),'$.letterhead')");
  const { settings } = await loadOrgSettings(await ctx());
  assert.equal(settings.color, '#17594e');
  assert.equal(settings.modules.performance, false);
  assert.deepEqual(settings.letterhead, defaultSettings().letterhead);
});

test('a broken body falls back to defaults and can be saved again', async t => {
  const { sqlite, ctx, save, read, title } = setup(t);
  await save('positions', positions('팀장'));
  await title('worker', '팀장');
  sqlite.exec("UPDATE org_settings SET body='{broken'");
  const errors = t.mock.method(console, 'error', () => {});
  assert.deepEqual(await loadOrgSettings(await ctx()), { settings: defaultSettings(), version: 1, logo: null, seal: null });
  assert.equal(errors.mock.callCount(), 1);
  await save('display', { color: '#17594e' });
  assert.equal((await read()).settings.color, '#17594e');
});

test('one audit row per change, and both tables are in the backup', async t => {
  const { run, save, title, audits, ctx } = setup(t);
  await save('positions', positions('시설장', '팀장'));
  await title('head', '시설장');
  await title('head', '시설장', '시설장');
  await save('approval', { headUserId: 'head', selfFinal: true, defaultChain: ['fin'] });
  await run({ action: 'org_logo_save', logo: png, version: 2 });
  await run({ action: 'org_logo_save', logo: '', version: 3 });
  await run({ action: 'org_profile_save', name: ' 새 이름 ', expectedName: 'org 기관' });
  await rejects(run({ action: 'org_profile_save', name: '또 다른 이름', expectedName: 'org 기관' }), 409);
  await rejects(run({ action: 'org_profile_save', name: '가'.repeat(81), expectedName: '새 이름' }), 400);
  await run({ action: 'org_profile_save', name: '가'.repeat(80), expectedName: '새 이름' });
  await save('positions', Array.from({ length: 12 }, (_, i) => ({ name: '가'.repeat(18) + String(i).padStart(2, '0') })).with(0, { name: '시설장' }));
  const rows = audits();
  assert.ok(rows.every(x => x.org_id === 'org' && x.actor_id === 'boss' && x.detail.length <= 200 && !x.detail.includes('@')));
  assert.deepEqual(rows.slice(0, 6).map(x => [x.action, x.detail]), [
    ['기관 설정 변경', '직위 · 시설장, 팀장'],
    ['직위 지정', '이름head · 시설장'],
    ['기관 설정 변경', '결재 규칙 · 기관장 이름head · 본인 전결 켬 · 기본 결재선 이름fin'],
    ['기관 로고 변경', ''],
    ['기관 로고 삭제', ''],
    ['기관 이름 변경', 'org 기관 → 새 이름'],
  ]);
  assert.equal(rows.length, 8);
  const backup = await (await backupAction({ action: 'backup_export' }, await ctx())).json();
  assert.equal(backup.counts.org_settings, 1);
  assert.deepEqual(backup.tables.member_titles, [{ org_id: 'org', user_id: 'head', title: '시설장' }]);
});
