// 기관별 설정: 읽기, 검증, 저장, 대표색 계산. 행이 없는 기관은 기본값(v0.18과 같은 동작)을 쓴다.
import { registerBackupTable } from './backup.mjs';
import { hasFinalRight } from './delegations.mjs';
import { generalDocumentKinds } from './document-kinds.mjs';
import { normalizeWorkRules, workRuleDefaults } from './work-rules.mjs';

registerBackupTable('org_settings', {
  columns: { org_id: 'text', body: 'text', logo: 'text?', seal: 'text?', version: 'integer', updated_by: 'text', updated_at: 'text' },
  key: ['org_id'],
});
registerBackupTable('member_titles', { columns: { org_id: 'text', user_id: 'text', title: 'text' }, key: ['user_id'] });

const actions = ['org_profile_save', 'org_settings_save', 'org_logo_save', 'org_seal_save', 'org_theme_preview', 'member_title_save'];
const adminGuard = "EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role='admin')";
const conflict = '설정이 바뀌었습니다. 새로고침해 주세요.';
// 로고와 직인은 data URL 그대로 둔다. 인쇄해도 흐리지 않을 만큼만 받는다.
const imageColumns = { logo: ['로고', 60000], seal: ['직인', 40000], stamp: ['도장', 40000] };
const letterheadLimits = { sender: 60, zip: 10, address: 120, phone: 30, fax: 30, email: 80, homepage: 100 };

export function defaultSettings() {
  return {
    v: 1, facilityType: '', color: '',
    modules: { budget: true, accounting: true, performance: true, hr: true },
    positions: [],
    docNumber: { prefix: '', style: 'plain', digits: 6 },
    hiddenKinds: [],
    workHours: { start: '09:00', end: '18:00', breakMinutes: 60 },
    approval: { headUserId: '', selfFinal: false, defaultChain: [] },
    // 전결권: 자기 차례에 남은 결재를 생략하고 문서를 끝낼 수 있는 직원.
    finalApprovers: [],
    // 공문 대장 담당자(서무): 받은 공문과 결재가 끝난 공문을 모두 보고 대장을 적는다.
    letterClerks: [],
    shiftWorkers: [],
    ...workRuleDefaults(),
    calendar: { shareLeave: false },
    assist: { prompt: false },
    letterhead: Object.fromEntries(Object.keys(letterheadLimits).map(key => [key, ''])),
  };
}

// ---- 검증 (DB를 보지 않는 규칙) ----

const check = (ok, label, fail) => { if (!ok) fail(400, label + '을(를) 확인해 주세요.'); };
const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
const hasExactKeys = (x, keys) => isObject(x) && Object.keys(x).length === keys.length && keys.every(key => Object.hasOwn(x, key));
const intIn = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;
const unique = list => new Set(list).size === list.length;
const isId = x => typeof x === 'string' && x.length > 0 && x.length <= 160;
const clockMinutes = x => typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? Number(x.slice(0, 2)) * 60 + Number(x.slice(3)) : NaN;

function normalizeColor(input, fail) {
  check(typeof input === 'string' && /^(#[0-9a-f]{6})?$/i.test(input), '대표색', fail);
  return input.toLowerCase();
}

export function normalizeSettings(input, fail) {
  const base = defaultSettings();
  check(hasExactKeys(input, Object.keys(base)) && input.v === 1, '기관 설정', fail);
  check(['', 'small-day', 'residential', 'center'].includes(input.facilityType), '시설 유형', fail);
  const color = normalizeColor(input.color, fail);

  const { modules, docNumber, workHours, approval } = input;
  check(hasExactKeys(modules, Object.keys(base.modules)) && Object.values(modules).every(x => typeof x === 'boolean'), '쓰는 메뉴', fail);
  if (modules.accounting && !modules.budget) fail(400, '회계는 예산·지출 메뉴와 함께 써야 합니다.');

  check(Array.isArray(input.positions) && input.positions.length <= 12 && input.positions.every(x => typeof x === 'string'), '직위', fail);
  const positions = input.positions.map(x => x.trim());
  check(positions.every(x => x.length >= 1 && x.length <= 20), '직위', fail);
  if (!unique(positions.map(x => x.normalize('NFKC').replace(/\s+/g, '').toLowerCase()))) fail(400, '같은 이름의 직위가 있습니다.');

  check(hasExactKeys(docNumber, Object.keys(base.docNumber)) && typeof docNumber.prefix === 'string'
    && docNumber.prefix.length <= 12 && /^[가-힣A-Za-z0-9]*$/.test(docNumber.prefix)
    && ['plain', 'ho'].includes(docNumber.style) && intIn(docNumber.digits, 1, 6), '문서번호 형식', fail);

  const { hiddenKinds } = input;
  check(Array.isArray(hiddenKinds) && unique(hiddenKinds) && hiddenKinds.every(x => generalDocumentKinds.includes(x)), '숨길 문서 종류', fail);
  if (hiddenKinds.includes('일반 기안')) fail(400, '일반 기안은 숨길 수 없습니다.');

  check(hasExactKeys(workHours, Object.keys(base.workHours)) && intIn(workHours.breakMinutes, 0, 240), '근무시간', fail);
  const span = clockMinutes(workHours.end) - clockMinutes(workHours.start);
  check(span > 0 && intIn(span - workHours.breakMinutes, 60, 720), '근무시간', fail);

  check(hasExactKeys(approval, Object.keys(base.approval)) && typeof approval.selfFinal === 'boolean'
    && (approval.headUserId === '' || isId(approval.headUserId)), '결재 규칙', fail);
  if (approval.selfFinal && !approval.headUserId) fail(400, '본인 전결을 쓰려면 기관장을 지정해 주세요.');
  const chain = approval.defaultChain;
  check(Array.isArray(chain) && chain.length <= 4 && chain.every(isId) && unique(chain), '기본 결재선', fail);

  const { finalApprovers, shiftWorkers, letterClerks } = input;
  check(Array.isArray(finalApprovers) && finalApprovers.length <= 8 && finalApprovers.every(isId) && unique(finalApprovers), '전결권', fail);
  check(Array.isArray(letterClerks) && letterClerks.length <= 8 && letterClerks.every(isId) && unique(letterClerks), '공문 대장 담당자', fail);
  check(Array.isArray(shiftWorkers) && shiftWorkers.length <= 300 && shiftWorkers.every(isId) && unique(shiftWorkers), '교대 근무 직원', fail);

  const { letterhead, calendar, assist } = input;
  check(hasExactKeys(assist, ['prompt']) && typeof assist.prompt === 'boolean', 'AI 부탁 글', fail);
  check(hasExactKeys(calendar, ['shareLeave']) && typeof calendar.shareLeave === 'boolean', '공용 일정', fail);
  check(hasExactKeys(letterhead, Object.keys(letterheadLimits)) && Object.entries(letterheadLimits).every(([key, max]) =>
    typeof letterhead[key] === 'string' && letterhead[key].trim().length <= max && !/[\u0000-\u001f\u007f]/.test(letterhead[key])), '공문에 적을 기관 정보', fail);

  return {
    v: 1, facilityType: input.facilityType, color,
    modules: { budget: modules.budget, accounting: modules.accounting, performance: modules.performance, hr: modules.hr },
    positions,
    docNumber: { prefix: docNumber.prefix, style: docNumber.style, digits: docNumber.digits },
    hiddenKinds: [...hiddenKinds],
    workHours: { start: workHours.start, end: workHours.end, breakMinutes: workHours.breakMinutes },
    approval: { headUserId: approval.headUserId, selfFinal: approval.selfFinal, defaultChain: [...chain] },
    finalApprovers: [...finalApprovers],
    letterClerks: [...letterClerks],
    shiftWorkers: [...shiftWorkers],
    ...normalizeWorkRules(input, check, fail),
    calendar: { shareLeave: calendar.shareLeave },
    assist: { prompt: assist.prompt },
    letterhead: Object.fromEntries(Object.keys(letterheadLimits).map(key => [key, letterhead[key].trim()])),
  };
}

export function normalizeImage(column, input, fail) {
  const [label, max] = imageColumns[column];
  if (input === '') return null;
  const match = typeof input === 'string' && input.length <= max
    && /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(input);
  check(match && match[2].length >= 16 && match[2].length % 4 === 0, label, fail);
  const head = atob(match[2].slice(0, 16));
  check(head.startsWith(match[1] === 'png' ? '\x89PNG' : '\xff\xd8\xff'), label, fail);
  return input;
}

// ---- 대표색 ----

const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const toHex = rgb => '#' + rgb.map(x => x.toString(16).padStart(2, '0')).join('');
const darken = hex => toHex(channels(hex).map(x => Math.floor(x * 0.94)));
function luminance(hex) {
  const [r, g, b] = channels(hex).map(x => x / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}
function darkenUntil(hex, ok) {
  for (let i = 0; i < 80 && !ok(hex); i++) hex = darken(hex);
  return hex;
}
export function brandTokens(hex) {
  const input = hex.toLowerCase();
  const brand = darkenUntil(input, x => contrast(x, '#ffffff') >= 4.5 && contrast(x, '#f4f5f3') >= 4.5);
  const tint = toHex(channels(brand).map(x => Math.round(x * 0.1 + 255 * 0.9)));
  const brandDark = darkenUntil(darken(brand), x => contrast(x, '#ffffff') >= 7 && contrast(x, tint) >= 7);
  const [r, g, b] = channels(brand);
  return { brand, brandDark, tint, adjusted: brand !== input, reddish: r > 140 && r > 1.6 * Math.max(g, b) };
}

// ---- 다른 모듈이 쓰는 판정 ----

// 꺼진 메뉴에서 새로 시작하는 일만 막는다. 승인·반려·회수와 마무리 작업은 여기에 넣지 않는다.
const moduleActions = new Map(Object.entries({
  budget: ['budget_create', 'budget_import', 'budget_change', 'budget_transfer', 'expense_submit'],
  accounting: ['income_resolve', 'ledger_opening_save', 'income_budget_save', 'bank_transfer', 'bank_opening_save'],
  performance: ['metric_create', 'metric_save', 'metric_review_submit', 'metric_link_set'],
  hr: ['attendance_in', 'hr_submit', 'hr_correction', 'hr_allocate', 'hr_leave_grant', 'roster_save', 'roster_fill', 'leave_notice_send', 'pay_rates_save', 'pay_profile_save', 'pay_make', 'pay_slip_save', 'pay_confirm'],
  projects: ['project_create', 'year_copy'],
}).flatMap(([key, list]) => list.map(action => [action, key])));
const migrationModules = new Map([['budgets', 'budget'], ['metrics', 'performance'], ['leave', 'hr'], ['projects', 'projects']]);

export function blockedByModules(settings, b) {
  const key = ['migration_preview', 'migration_commit'].includes(b.action) ? migrationModules.get(b.type) : moduleActions.get(b.action);
  // 승인된 초과근무의 결과보고는 이미 시작한 일의 마무리다. 승인된 품의의 지출 결의(expense_resolve)와 승인된 휴가의 취소(leave_cancel)도 같다.
  if (!key || b.action === 'hr_submit' && b.type === 'report') return false;
  const { modules } = settings;
  return key === 'projects' ? !modules.budget && !modules.performance : !modules[key];
}

export function mayApproveOwn(settings, userId) {
  return settings.approval.selfFinal && settings.approval.headUserId === userId;
}

// 퇴직하거나 결재 권한을 잃으면 저장된 기관장·본인 전결·전결권도 지운다. 나중에 복직해도 저절로 켜지지 않는다.
export function clearLostHead(q, org, userId) {
  const isHead = "json_extract(body,'$.approval.headUserId')=?";
  return q(`UPDATE org_settings SET body=json_set(body,
      '$.approval.headUserId',CASE WHEN ${isHead} THEN '' ELSE json_extract(body,'$.approval.headUserId') END,
      '$.approval.selfFinal',json(CASE WHEN ${isHead} OR NOT json_extract(body,'$.approval.selfFinal') THEN 'false' ELSE 'true' END),
      '$.finalApprovers',json((SELECT json_group_array(value) FROM json_each(body,'$.finalApprovers') WHERE value<>?))),version=version+1
    WHERE org_id=? AND CASE WHEN json_valid(body) THEN ${isHead} OR ${hasFinalRight('org_settings.org_id', '?')} END
      AND NOT EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role IN ('admin','manager','finance'))`,
  userId, userId, userId, org, userId, userId, org, userId);
}

// 퇴직하면 공문 대장 담당에서도 뺀다.
export const dropLetterClerk = (q, org, userId) => q(`UPDATE org_settings SET body=json_set(body,'$.letterClerks',json((SELECT json_group_array(value) FROM json_each(body,'$.letterClerks') WHERE value<>?))),version=version+1
  WHERE org_id=? AND CASE WHEN json_valid(body) THEN EXISTS(SELECT 1 FROM json_each(body,'$.letterClerks') WHERE value=?) END
    AND EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role='retired')`, userId, org, userId, org, userId);

// ---- 읽기 ----

export async function loadOrgSettings({ one, org }) {
  const row = await one('SELECT body,logo,seal,version FROM org_settings WHERE org_id=?', org);
  if (!row) return { settings: defaultSettings(), version: 0, logo: null, seal: null };
  let settings;
  try {
    // 나중에 생긴 항목이 없는 예전 설정은 그 항목만 기본값으로 채운다.
    settings = normalizeSettings({ ...defaultSettings(), ...JSON.parse(row.body) }, (status, message) => { throw new Error(message); });
  } catch {
    console.error('org settings body is invalid; using defaults');
    settings = defaultSettings();
  }
  return { settings, version: row.version, logo: row.logo, seal: row.seal };
}

// 적힌 사람 가운데 지금도 결재할 수 있는 이 기관 직원만 돌려준다.
async function eligibleApprovers({ all, org }, people) {
  const ids = [...new Set(people)].filter(Boolean);
  if (!ids.length) return new Map();
  const rows = await all(`SELECT user_id,name FROM members WHERE org_id=? AND role IN ('admin','manager','finance')
    AND user_id IN (${ids.map(() => '?').join(',')})`, org, ...ids);
  return new Map(rows.map(row => [row.user_id, row.name]));
}

export async function orgSettingsData({ one, all, org, m }) {
  const { settings, version, logo, seal } = await loadOrgSettings({ one, org });
  const { headUserId, selfFinal, defaultChain } = settings.approval;
  const eligible = await eligibleApprovers({ all, org }, [headUserId, ...defaultChain, ...settings.finalApprovers]);
  const headValid = eligible.has(headUserId);
  settings.approval = {
    headUserId: headValid ? headUserId : '',
    selfFinal: headValid && selfFinal,
    defaultChain: defaultChain.filter(id => eligible.has(id)),
  };
  settings.finalApprovers = settings.finalApprovers.filter(id => eligible.has(id));
  // 다른 직원의 근무시간은 관리자에게만 보낸다.
  if (m?.role !== 'admin') settings.memberHours = settings.memberHours.filter(x => x.userId === m?.user_id);
  return {
    settings, version, theme: themeOf(settings.color), logo,
    // 직인 그림은 관리자와, 결재가 끝난 공문을 여는 사람에게만 보낸다.
    ...(m?.role === 'admin' ? { seal } : {}),
    titles: await all('SELECT user_id,title FROM member_titles WHERE org_id=? ORDER BY user_id', org),
  };
}
function themeOf(color) {
  if (!color) return null;
  const { brand, brandDark, tint } = brandTokens(color);
  return { brand, brandDark, tint };
}

// ---- 쓰기 ----

const requireAdmin = ({ m, fail }) => { if (m.role !== 'admin') fail(403, '기관 관리자만 설정을 변경할 수 있습니다.'); };

const auditIfChanged = ({ q, org, user, now, uuid }, action, detail) => q(
  `INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
   SELECT ?,?,?,NULL,?,?,? WHERE changes()=1`, uuid(), org, user.id, action, detail.slice(0, 200), now());

// 한 열만 바꾼다. 버전, 관리자 권한, 추가 조건을 쓰는 문장 안에서 다시 확인한다.
async function saveColumn(ctx, column, value, { expectedVersion, action, detail, guards = [], after = [] }) {
  const { q, db, org, user, now, fail } = ctx;
  const where = [adminGuard, ...guards.map(([sql]) => sql)].join(' AND ');
  const args = [org, user.id, ...guards.flatMap(([, ...values]) => values)];
  const write = expectedVersion === 0
    ? q(`INSERT INTO org_settings(org_id,body,logo,seal,version,updated_by,updated_at) SELECT ?,?,?,?,1,?,?
        WHERE NOT EXISTS(SELECT 1 FROM org_settings WHERE org_id=?) AND ${where}`,
      org, column === 'body' ? value : JSON.stringify(defaultSettings()), ...['logo', 'seal'].map(name => column === name ? value : null),
      user.id, now(), org, ...args)
    : q(`UPDATE org_settings SET ${column}=?,version=version+1,updated_by=?,updated_at=? WHERE org_id=? AND version=? AND ${where}`,
      value, user.id, now(), org, expectedVersion, ...args);
  const [outcome] = await db.batch([write, auditIfChanged(ctx, action, detail), ...after]);
  if (!outcome.meta.changes) fail(409, conflict);
  return expectedVersion + 1;
}

const checkVersion = (version, fail) => check(Number.isSafeInteger(version) && version >= 0, '설정 버전', fail);

async function checkApprovers(ctx, { headUserId = '', defaultChain = [], finalApprovers = [] }) {
  const people = [headUserId, ...defaultChain, ...finalApprovers].filter(Boolean);
  const eligible = await eligibleApprovers(ctx, people);
  check(!headUserId || eligible.has(headUserId), '기관장', ctx.fail);
  check(defaultChain.every(id => eligible.has(id)), '기본 결재선', ctx.fail);
  check(finalApprovers.every(id => eligible.has(id)), '전결권', ctx.fail);
  return { people, names: eligible };
}

// renames는 직위 이름 바꾸기 [{from,to}]. 직원에게 지정된 직위도 같은 batch에서 바뀐다.
export async function writeOrgSettings(ctx, { expectedVersion, next, action, detail, renames = [] }) {
  const { q, one, org, fail } = ctx;
  requireAdmin(ctx);
  checkVersion(expectedVersion, fail);
  const settings = normalizeSettings(next, fail);
  const stored = await loadOrgSettings(ctx);
  if (stored.version !== expectedVersion) fail(409, conflict);

  const guards = [];
  // 바꾸지 않은 결재 규칙은 다시 묻지 않는다. 기관장이 퇴직한 뒤에도 색이나 메뉴는 저장되어야 한다.
  const changed = key => JSON.stringify(settings[key]) !== JSON.stringify(stored.settings[key]);
  const { people } = await checkApprovers(ctx, { ...(changed('approval') ? settings.approval : {}),
    ...(changed('finalApprovers') ? { finalApprovers: settings.finalApprovers } : {}) });
  if (people.length) {
    guards.push([`NOT EXISTS(SELECT 1 FROM json_each(?) AS a WHERE NOT EXISTS(SELECT 1 FROM members AS p
      WHERE p.org_id=? AND p.user_id=a.value AND p.role IN ('admin','manager','finance')))`, JSON.stringify(people), org]);
  }
  const removed = stored.settings.positions.filter(name => !renames.some(r => r.from === name)
    && (!settings.positions.includes(name) || renames.some(r => r.to === name)));
  if (removed.length) {
    // 퇴직자의 직위는 지난 문서 표시에만 쓰이므로 막지 않는다.
    const inUse = `SELECT count(*) AS n FROM member_titles AS t JOIN members AS p ON p.org_id=t.org_id AND p.user_id=t.user_id
      WHERE t.org_id=? AND p.role<>'retired' AND t.title IN (SELECT value FROM json_each(?))`;
    const { n } = await one(inUse, org, JSON.stringify(removed));
    if (n) fail(409, `이 직위를 쓰는 직원이 ${n}명 있습니다.`);
    guards.push([`(${inUse})=0`, org, JSON.stringify(removed)]);
  }
  // 한 문장으로 바꿔야 두 직위의 이름을 서로 맞바꿔도 섞이지 않는다.
  const pairs = JSON.stringify(renames);
  const after = renames.length ? [q(`UPDATE member_titles SET title=(SELECT json_extract(value,'$.to') FROM json_each(?)
      WHERE json_extract(value,'$.from')=member_titles.title)
    WHERE org_id=? AND title IN (SELECT json_extract(value,'$.from') FROM json_each(?)) AND changes()=1`, pairs, org, pairs)] : [];
  return saveColumn(ctx, 'body', JSON.stringify(settings), { expectedVersion, action, detail, guards, after });
}

const moduleLabels = { budget: '예산·지출', accounting: '회계', performance: '사업 실적', hr: '근태' };
const listOr = (list, empty) => list.join(', ') || empty;
// 구역 이름 → 설정 키, 활동 기록에 적을 이름과 요약.
const sections = {
  display: { key: 'color', label: '대표색', summary: s => s.color || '기본색' },
  modules: { key: 'modules', label: '쓰는 메뉴', summary: s => listOr(Object.keys(moduleLabels).filter(k => s.modules[k]).map(k => moduleLabels[k]), '없음') },
  positions: { key: 'positions', label: '직위', summary: s => listOr(s.positions, '없음') },
  docNumber: { key: 'docNumber', label: '문서번호 형식', summary: ({ docNumber: d }) => `앞머리 ${d.prefix || '없음'} · ${d.style === 'ho' ? '제…호' : '기본'} · ${d.digits}자리` },
  kinds: { key: 'hiddenKinds', label: '숨긴 문서 종류', summary: s => listOr(s.hiddenKinds, '없음') },
  workHours: { key: 'workHours', label: '근무시간', summary: ({ workHours: w }) => `${w.start}~${w.end} · 휴게 ${w.breakMinutes}분` },
  approval: { key: 'approval', label: '결재 규칙', summary: ({ approval: a }, names) =>
    `기관장 ${names.get(a.headUserId) ?? '없음'} · 본인 전결 ${a.selfFinal ? '켬' : '끔'} · 기본 결재선 ${a.defaultChain.map(id => names.get(id)).join(' → ') || '없음'}` },
  finalApprovers: { key: 'finalApprovers', label: '전결권', summary: (s, names) => listOr(s.finalApprovers.map(id => names.get(id)), '없음') },
  letterClerks: { key: 'letterClerks', label: '공문 대장 담당자', summary: s => s.letterClerks.length ? s.letterClerks.length + '명' : '없음' },
  shiftWorkers: { key: 'shiftWorkers', label: '교대 근무 직원', summary: s => s.shiftWorkers.length ? s.shiftWorkers.length + '명' : '없음' },
  shifts: { key: 'shifts', label: '근무조', summary: s => listOr(s.shifts.map(x => `${x.name} ${x.start}~${x.end}`), '없음') },
  memberHours: { key: 'memberHours', label: '직원별 근무시간', summary: s => s.memberHours.length ? s.memberHours.length + '명' : '없음' },
  holidays: { key: 'holidays', label: '쉬는 날', summary: s => s.holidays.length + '일' },
  workLimit: { key: 'workLimit', label: '주간 한도', summary: ({ workLimit: w }) => w.on ? `${w.hours}시간 · ${w.warnHours}시간 전부터 알림` : '알리지 않음' },
  leaveRule: { key: 'leaveRule', label: '연차 기준', summary: ({ leaveRule: r }) => `${r.basis === 'hire' ? '입사일' : '1월 1일'} · 추가 ${r.extraDays}일` },
  leaveTypes: { key: 'leaveTypes', label: '휴가 종류', summary: s => listOr(s.leaveTypes.map(x => x.name + (x.limitDays ? ` ${x.limitDays}일` : '')), '연차만') },
  calendar: { key: 'calendar', label: '공용 일정', summary: s => s.calendar.shareLeave ? '휴가를 모두에게 보임' : '휴가를 본인과 관리자만 봄' },
  assist: { key: 'assist', label: 'AI 부탁 글', summary: s => s.assist.prompt ? '켬' : '끔' },
  letterhead: { key: 'letterhead', label: '공문에 적을 기관 정보', summary: ({ letterhead: l }) => l.sender || '발신 명의 없음' },
};

// 직위는 [{name, was?}]로 받는다. was는 지금 저장된 이름이어야 한다.
function readPositions(value, stored, fail) {
  check(Array.isArray(value) && value.length <= 12 && value.every(x => isObject(x) && typeof x.name === 'string'
    && Object.keys(x).every(key => key === 'name' || key === 'was')
    && (x.was === undefined || stored.includes(x.was))), '직위', fail);
  const renamed = value.filter(x => x.was !== undefined);
  check(unique(renamed.map(x => x.was)), '직위', fail);
  return {
    names: value.map(x => x.name),
    renames: renamed.map(x => ({ from: x.was, to: x.name.trim() })).filter(x => x.from !== x.to),
  };
}

async function saveSection(b, ctx) {
  const { fail } = ctx;
  check(typeof b.section === 'string' && Object.hasOwn(sections, b.section), '설정 구역', fail);
  checkVersion(b.version, fail);
  const { key, label, summary } = sections[b.section];
  const stored = await loadOrgSettings(ctx);
  if (stored.version !== b.version) fail(409, conflict);
  let value = b.value, renames = [];
  if (b.section === 'display') {
    check(hasExactKeys(value, ['color']), '대표색', fail);
    value = value.color;
  }
  if (b.section === 'positions') ({ names: value, renames } = readPositions(value, stored.settings.positions, fail));
  const next = normalizeSettings({ ...stored.settings, [key]: value }, fail);
  if (b.section === 'shifts') {
    const today = new Date(Date.now() + 32400000).toISOString().slice(0, 10);
    const used = await ctx.all('SELECT DISTINCT shift_id FROM work_rosters WHERE org_id=? AND work_date>=?', ctx.org, today);
    if (used.some(x => stored.settings.shifts.some(s => s.id === x.shift_id) && !next.shifts.some(s => s.id === x.shift_id))) fail(400, '오늘 이후 근무표에 있는 근무조는 지울 수 없습니다. 근무표를 먼저 바꿔 주세요.');
  }
  if (b.section === 'memberHours') {
    const added = next.memberHours.map(x => x.userId).filter(id => !stored.settings.memberHours.some(x => x.userId === id));
    const staff = await ctx.all("SELECT user_id FROM members WHERE org_id=? AND role<>'retired'", ctx.org);
    check(added.every(id => staff.some(x => x.user_id === id)), '직원별 근무시간', fail);
  }
  if (['shiftWorkers', 'letterClerks'].includes(b.section)) {
    const staff = await ctx.all("SELECT user_id FROM members WHERE org_id=? AND role<>'retired'", ctx.org);
    check(next[b.section].every(id => staff.some(x => x.user_id === id)), label, fail);
  }
  const { names } = await checkApprovers(ctx, b.section === 'approval' ? next.approval : b.section === 'finalApprovers' ? next : {});
  const version = await writeOrgSettings(ctx, { expectedVersion: b.version, next, renames,
    action: '기관 설정 변경', detail: `${label} · ${summary(next, names)}` });
  // 양식에는 결재자가 사람으로 박혀 있다. 관리자가 고르면 이전 기관장 자리를 새 기관장으로 바꾼다.
  const was = stored.settings.approval.headUserId, now = next.approval.headUserId;
  if (b.section === 'approval' && b.swapHead === true && was && now && was !== now) {
    const hit = (await ctx.all('SELECT id,approvers,version FROM approval_templates WHERE org_id=?', ctx.org))
      .map(x => ({ ...x, list: JSON.parse(x.approvers) })).filter(x => x.list.includes(was));
    // 새 기관장이 앞에도 있으면 뒤쪽 자리를 남긴다. 앞을 남기면 최종 결재가 다른 사람에게 넘어간다.
    const swap = list => list.map(id => id === was ? now : id).filter((id, i, all) => all.lastIndexOf(id) === i);
    if (hit.length) await ctx.db.batch([...hit.map(x => ctx.q('UPDATE approval_templates SET approvers=?,version=version+1 WHERE org_id=? AND id=? AND version=?',
      JSON.stringify(swap(x.list)), ctx.org, x.id, x.version)),
      ctx.q('INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) VALUES(?,?,?,NULL,?,?,?)', ctx.uuid(), ctx.org, ctx.user.id,
        '양식 결재선 변경', `기관장 변경 · 양식 ${hit.length}개`, ctx.now())]);
  }
  return version;
}

async function saveTitle(b, ctx) {
  const { q, one, db, org, user, fail, required } = ctx;
  const userId = required(b.userId, 160, '직원');
  check(typeof b.title === 'string', '직위', fail);
  check(typeof b.expectedTitle === 'string', '기존 직위', fail);
  const title = b.title.trim();
  const target = await one(`SELECT p.name,COALESCE(t.title,'') AS title FROM members p
    LEFT JOIN member_titles t ON t.org_id=p.org_id AND t.user_id=p.user_id WHERE p.org_id=? AND p.user_id=?`, org, userId);
  check(target, '직원', fail);
  check(!title || (await loadOrgSettings(ctx)).settings.positions.includes(title), '직위', fail);
  const changed = '직위가 바뀌었습니다. 새로고침해 주세요.';
  if (target.title !== b.expectedTitle) fail(409, changed);
  if (target.title === title) return;
  const write = title
    ? q(`INSERT INTO member_titles(org_id,user_id,title) SELECT ?,?,?
        WHERE COALESCE((SELECT title FROM member_titles WHERE org_id=? AND user_id=?),'')=? AND ${adminGuard}
          AND EXISTS(SELECT 1 FROM org_settings AS s,json_each(s.body,'$.positions') AS p WHERE s.org_id=? AND p.value=?)
        ON CONFLICT(org_id,user_id) DO UPDATE SET title=excluded.title`,
      org, userId, title, org, userId, b.expectedTitle, org, user.id, org, title)
    : q(`DELETE FROM member_titles WHERE org_id=? AND user_id=? AND title=? AND ${adminGuard}`, org, userId, b.expectedTitle, org, user.id);
  const [outcome] = await db.batch([write, auditIfChanged(ctx, '직위 지정', `${target.name} · ${title || '직위 없음'}`)]);
  if (!outcome.meta.changes) fail(409, changed);
}

export async function orgSettingsAction(b, ctx) {
  if (!actions.includes(b.action)) return null;
  const { q, db, org, user, fail, required, result } = ctx;
  requireAdmin(ctx);
  switch (b.action) {
    case 'org_profile_save': {
      const name = required(b.name, 80, '기관 이름');
      check(typeof b.expectedName === 'string', '기존 기관 이름', fail);
      const [outcome] = await db.batch([
        q(`UPDATE organizations SET name=? WHERE id=? AND name=? AND ${adminGuard}`, name, org, b.expectedName, org, user.id),
        auditIfChanged(ctx, '기관 이름 변경', `${b.expectedName} → ${name}`),
      ]);
      if (!outcome.meta.changes) fail(409, '기관 이름이 바뀌었습니다. 새로고침해 주세요.');
      return result({ ok: true });
    }
    case 'org_settings_save':
      return result({ ok: true, version: await saveSection(b, ctx) });
    case 'org_logo_save':
    case 'org_seal_save': {
      checkVersion(b.version, fail);
      const column = b.action === 'org_logo_save' ? 'logo' : 'seal', [label] = imageColumns[column];
      const image = normalizeImage(column, b[column], fail);
      const version = await saveColumn(ctx, column, image, { expectedVersion: b.version, action: `기관 ${label} ${image ? '변경' : '삭제'}`, detail: '' });
      return result({ ok: true, version });
    }
    case 'org_theme_preview': {
      const color = normalizeColor(b.color, fail);
      check(color, '대표색', fail);
      return result(brandTokens(color));
    }
    case 'member_title_save':
      await saveTitle(b, ctx);
      return result({ ok: true });
  }
}
