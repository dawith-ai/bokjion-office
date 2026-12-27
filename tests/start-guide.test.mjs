import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { openDatabase, officeAdapter } from '../selfhost/database.mjs';
import { processOffice } from '../lib/office.mjs';
import { backupAction } from '../lib/backup.mjs';
import { onboardingData, onboardingAction } from '../lib/onboarding.mjs';

test('onboarding marks: own only, seven items, no audit, in backup', async () => {
  const sql = openDatabase(':memory:'), db = officeAdapter(sql);
  async function request(id, org, payload, status = 200) {
    const res = await processOffice(new Request('https://test.local/api/office' + (org ? '?org=' + org : ''), payload ? {
      method: 'POST', headers: { origin: 'https://test.local', 'content-type': 'application/json' }, body: JSON.stringify(payload),
    } : {}), db, { id, email: id + '@example.test', name: id });
    const body = await res.json();
    assert.equal(res.status, status, JSON.stringify(body));
    return body;
  }
  const q = (s, ...a) => db.prepare(s).bind(...a);
  const all = async (s, ...a) => (await q(s, ...a).all()).results;
  const one = (s, ...a) => q(s, ...a).first();
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const result = (data, status = 200) => Response.json(data, { status });
  const { id: org } = await request('owner', '', { action: 'create_org', name: '기관' }, 201);
  const { id: foreign } = await request('outsider', '', { action: 'create_org', name: '다른 기관' }, 201);
  await request('owner', org, { action: 'invite', email: 'writer@example.test', role: 'staff' });
  await request('writer', org, { action: 'join' });
  const ctx = async (id, o = org) => ({
    q, one, all, db, org: o, m: await one('SELECT * FROM members WHERE org_id=? AND user_id=?', o, id), user: { id },
    now: () => new Date().toISOString(), fail, result,
  });
  const act = async (id, payload, status = 200, o = org) => {
    try { assert.equal((await onboardingAction(payload, await ctx(id, o))).status, status); }
    catch (e) { if (!e.status) throw e; assert.equal(e.status, status, e.message); }
  };
  const marks = async id => (await onboardingData({ all, org, user: { id } })).marks;
  const count = table => sql.prepare('SELECT count(*) n FROM ' + table).get().n;

  const audits = count('audit');
  assert.equal(await onboardingAction({ action: 'other' }, {}), null);
  await act('owner', { action: 'onboarding_mark', item: 'solo' });
  await act('owner', { action: 'onboarding_mark', item: 'solo' });
  await act('owner', { action: 'onboarding_mark', item: 'guide_hidden' });
  assert.equal(count('onboarding_marks'), 2);
  await act('owner', { action: 'onboarding_mark', item: 'anything' }, 400);
  await act('owner', { action: 'onboarding_unmark', item: 'solo' }, 400);
  assert.deepEqual(await marks('writer'), []);
  await act('writer', { action: 'onboarding_unmark', item: 'guide_hidden' });
  assert.deepEqual(await marks('owner'), ['guide_hidden', 'solo']);
  await act('owner', { action: 'onboarding_unmark', item: 'guide_hidden' });
  assert.deepEqual(await marks('owner'), ['solo']);
  await act('owner', { action: 'onboarding_mark', item: 'solo' }, 403, foreign);
  await request('owner', foreign, null, 403);
  assert.equal(count('audit'), audits);

  const exported = await (await backupAction({ action: 'backup_export' }, await ctx('owner'))).json();
  assert.deepEqual(exported.tables.onboarding_marks.map(r => r.item), ['solo']);
});

const source = fs.readFileSync(new URL('../public/office/start-guide.js', import.meta.url), 'utf8');
const member = (user_id, role) => ({ user_id, name: user_id + ' 직원', role });
function screen({ role = 'admin', members = [member('me', role)], host = 'office.example.org', marks = [], docs = [], modules = {}, settings, name = '행복센터' } = {}) {
  const sent = [];
  const context = {
    data: { user: { id: 'me', name: '나' }, role, members, organization: { name }, documents: docs, invitations: [], onboarding: { marks },
      modules: { projects: [], budgets: [], expenses: [], attendance: [], ...modules }, orgSettings: settings && { settings, titles: [] } },
    location: { hostname: host },
    roles: { admin: '기관 관리자', manager: '결재 관리자', finance: '회계 담당', staff: '일반 직원' },
    esc: x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    presetPickerHtml: () => '<p>묶음 목록</p>',
    homeProjectForm: () => '<form data-action="project_create"><button class="primary">첫 사업 등록</button></form>',
    api: async b => { sent.push(b); return {}; },
    action: b => sent.push(b),
    say: () => {},
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const steps = () => context.guideSteps(context.data, context.data.onboarding.marks, host);
  return { context, sent, steps, ids: () => steps().map(s => s.id).join(' '), done: id => steps().find(s => s.id === id).done };
}
const settings = (modules = {}, extra = {}) => ({ facilityType: '', modules: { budget: true, accounting: true, performance: true, hr: true, ...modules }, approval: { headUserId: '', defaultChain: [] }, ...extra });
const approved = [{ id: 'd', author_id: 'me', status: 'approved', approvers: ['me'], step: 1 }];
const aSteps = 'A1 A2 A3 A4 A5';
const withFinance = [member('me', 'admin'), member('money', 'finance')];

test('guide steps per role and state', () => {
  assert.equal(screen({ members: withFinance }).ids(), aSteps + ' A7');
  assert.equal(screen({ members: withFinance, host: 'localhost' }).ids(), 'A1 A6 A2 A3 A4 A5 A7');
  assert.equal(screen({ members: withFinance, host: '127.0.0.1' }).ids(), 'A1 A6 A2 A3 A4 A5 A7');
  // 관리자가 회계를 겸하면 뒤에 F 단계가 붙는다.
  assert.equal(screen().ids(), aSteps + ' F1 F2 F3');
  assert.equal(screen({ settings: settings({ budget: false, accounting: false }) }).ids(), aSteps);
  assert.equal(screen({ role: 'manager' }).ids(), 'S1 S5 S2 M1 S3 S4');
  assert.equal(screen({ role: 'staff' }).ids(), 'S1 S5 S2 S3 S4');
  assert.equal(screen({ role: 'staff', settings: settings({ hr: false }) }).ids(), 'S1 S5 S3 S4');
  assert.equal(screen({ role: 'finance' }).ids(), 'S1 S5 M1 F1 F2 F3');
  assert.equal(screen({ role: 'finance', settings: settings({ budget: false, accounting: false }) }).ids(), 'S1 S5 S2 M1 S3 S4');
  assert.equal(screen({ role: 'finance', settings: settings({ accounting: false }) }).ids(), 'S1 S5 M1 F1 F2');

  assert.equal(screen().done('A2'), false);
  assert.equal(screen({ marks: ['solo'] }).done('A2'), true);
  assert.equal(screen().done('A4'), false);
  assert.equal(screen({ docs: approved }).done('A4'), true);
  assert.equal(screen({ settings: settings({}, { facilityType: 'center' }) }).done('A1'), true);

  const turn = (status, step, ...acts) => screen({ role: 'manager', docs: [{ author_id: 'x', status, approvers: ['me', 'y'], step, history: acts.map(([actor_id, action]) => ({ actor_id, action })) }] }).done('M1');
  assert.equal(turn('pending', 0), false);
  assert.equal(turn('pending', 1, ['me', '결재 승인']), true);
  // 다른 사람이 대결하거나 전결해 내 차례가 지나간 것은 내가 처리한 것이 아니다.
  assert.equal(turn('approved', 2, ['z', '전결 승인']), false);
  assert.equal(turn('rejected', 0, ['me', '결재 반려']), true);
  assert.equal(turn('withdrawn', 0), false);
});

test('guide panel: one open step, one primary button, escaping and folding', () => {
  const view = screen({ name: '<b>센터</b>' });
  const html = view.context.startGuide();
  assert.equal(html.match(/<details open>/g).length, 1);
  assert.equal(html.match(/class="primary"/g)?.length ?? 0, 0); // A1의 주 버튼은 설정 묶음이 그린다.
  assert.ok(html.includes('&lt;b&gt;센터&lt;/b&gt; 시작하기') && !html.includes('<b>센터'));
  assert.equal(view.context.startGuideFooter(), '');

  const next = screen({ marks: ['preset_skipped'] }).context.startGuide();
  assert.equal(next.match(/class="primary"/g).length, 1);
  assert.match(next, /<details open><summary>직원 초대/);

  assert.match(html, /4단계 중 0단계/);
  assert.match(html, /나중에 해도 되는 일 4가지/);
  const late = screen({ marks: ['preset_skipped', 'solo'], docs: approved, settings: settings({}, { approval: { headUserId: 'me', defaultChain: [] } }) }).context.startGuide();
  assert.match(late, /바로 쓰셔도 됩니다/);
  assert.match(late, /<details class="work-details" open>.*<details open><summary>백업 파일/s);
  assert.match(view.context.guideShortcut('Mozilla/5.0 (iPhone) KAKAOTALK 11'), /다른 브라우저/);
  for (const [agent, touch] of [['Mozilla/5.0 (Linux; Android 15)', 5], ['Mozilla/5.0 (Macintosh)', 5]]) assert.match(view.context.guideShortcut(agent, touch), /홈 화면에 추가/);
  assert.match(view.context.guideShortcut('Mozilla/5.0 (Macintosh)', 0), /⌘/);

  const form = screen({ role: 'finance', marks: ['profile_ok', 'shortcut_ok'], docs: [{ author_id: 'x', status: 'approved', approvers: ['me'], step: 1, history: [{ actor_id: 'me', action: '결재 승인' }] }] }).context.startGuide();
  assert.match(form, /<details open><summary>올해 사업과 예산 넣기/);
  assert.equal(form.match(/class="primary"/g).length, 1);

  const folded = screen({ marks: ['guide_hidden'] });
  assert.equal(folded.context.startGuide(), '');
  assert.match(folded.context.startGuideFooter(), /시작 안내 다시 보기/);

  for (const [dataset, expected] of [[{ guideMark: 'solo' }, ['onboarding_mark', 'solo']], [{ guideHide: '' }, ['onboarding_mark', 'guide_hidden']], [{ guideShow: '' }, ['onboarding_unmark', 'guide_hidden']]]) {
    assert.equal(folded.context.startGuideClick({ dataset }), true);
    assert.deepEqual([folded.sent.at(-1).action, folded.sent.at(-1).item], expected);
  }
  assert.equal(folded.context.startGuideClick({ dataset: {} }), false);
});

test('guide shows the closing sentence exactly once', () => {
  const view = screen({ role: 'staff', marks: ['profile_ok', 'shortcut_ok'], docs: approved, modules: { attendance: [{ user_id: 'me' }] } });
  assert.match(view.context.startGuide(), /준비가 끝났습니다\. 이 안내는 이제 보이지 않습니다\./);
  assert.equal(view.context.startGuide(), '');
  assert.equal(view.context.startGuideFooter(), '');
  assert.deepEqual(view.sent.map(b => [b.action, b.item]), [['onboarding_mark', 'guide_hidden']]);
});
