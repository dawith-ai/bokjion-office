// 급여. 요율과 직원별 기준을 적어 두면 승인된 초과근무로 초안을 만들고, 확정하면 직원이 자기 명세서를 본다.
// 계산은 computeSlip 한 곳에서 한다. 소득세는 간이세액표를 담지 않아 사람이 넣는다.
import { registerBackupTable } from './backup.mjs';
import { notCancelled } from './leave-types.mjs';
import { addDays, planFor, spanMinutes, workMinutes } from './work-rules.mjs';

registerBackupTable('pay_rates', { columns: { org_id: 'text', from_month: 'text', body: 'text', version: 'integer' }, key: ['from_month'] });
registerBackupTable('pay_profiles', { columns: { org_id: 'text', user_id: 'text', from_month: 'text', body: 'text', version: 'integer' }, key: ['user_id', 'from_month'] });
registerBackupTable('pay_months', { columns: { org_id: 'text', month: 'text', status: 'text', pay_day: 'text', version: 'integer', actor_id: 'text', changed_at: 'text', reason: 'text' }, key: ['month'] });
registerBackupTable('pay_slips', { columns: { org_id: 'text', month: 'text', user_id: 'text', input: 'text', body: 'text', version: 'integer', read_at: 'text?' }, key: ['month', 'user_id'] });

// 요율은 백만분율이고 직원과 기관이 낸 것을 더한 값이다(산재와 고용안정은 기관만 낸다).
// 국민연금: 법률 제20903호 부칙 제4조. 건강: 국민건강보험법 시행령 제44조. 장기요양: 노인장기요양보험법 시행령 제4조.
// 실업급여와 고용안정(150명 미만): 보험료징수법 시행령 제12조. 상·하한과 최저시급은 해마다 고시하므로 아는 값까지만 둔다.
// 2026년 12월에 확인: 국민연금공단 기준소득월액 표(2027년 6월까지), 최저임금위원회 2027년 고시, 복지부 2027년 장기요양 0.9994%와 건강 7.19%.
// 실업급여 요율을 2.0%로 올리는 계획은 발표됐지만 시행일을 확인하지 못해 1.8%로 둔다.
export function suggestRates(month) {
  const year = Number(month.slice(0, 4)), late = month >= '2026-07';
  return { pension: Math.min(130000, 95000 + Math.max(0, year - 2026) * 5000), pensionMin: late ? 410000 : 400000, pensionMax: late ? 6590000 : 6370000,
    health: 71900, care: year >= 2027 ? 9994 : 9448, employment: 18000, stable: 2500, accident: 0, minWage: { 2026: 10320, 2027: 10700 }[year] ?? 0, premium: true, known: year <= 2027 };
}
const cut10 = n => Math.floor(n / 10) * 10;
const hoursText = n => Math.floor(n / 60) + '시간' + (n % 60 ? ' ' + n % 60 + '분' : '');
const won = n => n.toLocaleString('ko-KR') + '원';

export function computeSlip(profile, rates, input) {
  const hourlyPaid = profile.kind === 'hour', items = profile.items, ordinary = items.filter(x => x.ordinary).reduce((n, x) => n + x.amount, 0);
  // 통상시급은 원 미만을 올려 적게 주는 일이 없게 한다.
  const hourly = hourlyPaid ? profile.base + Math.ceil(ordinary / profile.hours) : Math.ceil((profile.base + ordinary) / profile.hours);
  const pay = [], add = (name, amount, how = '', taxfree = false) => { if (amount) pay.push({ name, amount, how, taxfree }); };
  const { days, of } = input.part, share = n => days === of ? n : Math.ceil(n * days / of), partial = n => days === of ? '' : `${won(n)} × ${days}일 ÷ ${of}일`;
  if (hourlyPaid) {
    add('기본급', Math.ceil(profile.base * input.work / 60), `${won(profile.base)} × ${hoursText(input.work)}`);
    add('주휴수당', Math.ceil(profile.base * input.rest / 60), `${won(profile.base)} × ${hoursText(input.rest)}`);
  } else add('기본급', share(profile.base), partial(profile.base));
  for (const x of items) add(x.name, share(x.amount), partial(x.amount), x.taxfree);
  // 배율은 열 배로 적어 소수를 쓰지 않는다. 5명 미만 기관은 가산하지 않는다.
  const over = (name, minutes, times) => add(name, Math.ceil(hourly * times * minutes / 600), `통상시급 ${won(hourly)} × ${times / 10} × ${hoursText(minutes)}`);
  over('연장근로수당', input.extra, rates.premium ? 15 : 10);
  over('휴일근로수당', input.holiday, rates.premium ? 15 : 10);
  over('휴일근로수당 (8시간 넘은 시간)', input.holidayOver, rates.premium ? 20 : 10);
  if (rates.premium) over('야간근로수당', input.night, 5);
  for (const x of input.adds) add(x.name, x.amount, '이번 달만', x.taxfree);
  if (input.unpaid) add('무급휴가', -Math.min(Math.floor(hourly * input.unpaid / 60), pay.reduce((n, x) => n + x.amount, 0)), `통상시급 ${won(hourly)} × ${hoursText(input.unpaid)}`);
  const gross = pay.reduce((n, x) => n + x.amount, 0), taxable = Math.max(0, gross - pay.filter(x => x.taxfree).reduce((n, x) => n + x.amount, 0));

  const base = (own, fallback) => own ?? fallback, half = (amount, rate) => cut10(amount * rate / 2e6), percent = rate => +(rate / 1e4 / 2).toFixed(4) + '%';
  const pensionBase = Math.min(rates.pensionMax, Math.max(rates.pensionMin, Math.floor(base(profile.pensionBase, taxable) / 1000) * 1000)), healthBase = base(profile.healthBase, taxable);
  const due = {
    pension: profile.pension && taxable ? half(pensionBase, rates.pension) : 0, health: profile.health ? half(healthBase, rates.health) : 0,
    employment: profile.employment ? half(taxable, rates.employment) : 0, tax: profile.tax,
  };
  const own = k => input.fixed[k] ?? due[k];
  due.care = cut10(own('health') * rates.care / rates.health);
  due.localTax = cut10(own('tax') / 10);
  const how = { pension: `${won(pensionBase)} × ${percent(rates.pension)}`, health: `${won(healthBase)} × ${percent(rates.health)}`, care: `건강보험료 × ${+(rates.care / rates.health * 100).toFixed(2)}%`,
    employment: `${won(taxable)} × ${percent(rates.employment)}`, tax: '간이세액표', localTax: '소득세 × 10%' };
  const cuts = [];
  for (const [k, name] of Object.entries(cutNames)) if (own(k)) cuts.push({ name, amount: own(k), how: input.fixed[k] === null ? how[k] : '직접 넣음' });
  for (const x of [...profile.cuts, ...input.cuts]) cuts.push({ name: x.name, amount: x.amount, how: '' });
  const deduct = cuts.reduce((n, x) => n + x.amount, 0);
  // 기관이 따로 내는 돈. 직원 몫을 고지 금액으로 고쳤으면 기관도 같은 금액을 낸다.
  const employer = [...['pension', 'health', 'care', 'employment'].map(k => ({ name: cutNames[k], amount: own(k) })),
    { name: '고용안정·직업능력개발', amount: profile.employment ? cut10(taxable * rates.stable / 1e6) : 0 }, { name: '산재보험', amount: cut10(taxable * rates.accident / 1e6) }].filter(x => x.amount);
  const monthly = hourlyPaid ? hourly : (profile.base + items.reduce((n, x) => n + x.amount, 0)) / profile.hours;
  return { hourly, pay, cuts, gross, taxable, deduct, net: gross - deduct, employer, low: rates.minWage > 0 && monthly < rates.minWage,
    times: { work: hourlyPaid ? input.work : 0, extra: input.extra, night: input.night, holiday: input.holiday + input.holidayOver } };
}
const cutNames = { pension: '국민연금', health: '건강보험', care: '장기요양보험', employment: '고용보험', tax: '소득세', localTax: '지방소득세' };

// 22시부터 다음 날 6시까지 겹치는 분. 쉬는 시간은 낮 시간에서 먼저 뺀다. from과 length는 분이다.
export function nightMinutes(from, length, breakMinutes) {
  let night = 0;
  for (const a of [-120, 1320, 2760]) night += Math.max(0, Math.min(from + length, a + 480) - Math.max(from, a));
  return Math.min(night, Math.max(0, length - breakMinutes));
}
const clock = x => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
const emptyInput = of => ({ part: { days: of, of }, work: 0, rest: 0, extra: 0, night: 0, holiday: 0, holidayOver: 0, unpaid: 0, adds: [], cuts: [],
  fixed: { pension: null, health: null, care: null, employment: null, tax: null, localTax: null } });

// 근태에서 이번 달 값을 읽는다. 사람이 고칠 수 있는 첫 값이고, 확인할 것은 notes에 적는다.
export function suggestInput({ month, userId, settings, profile, hire, reports, leaves, roster, mode, premium = true, retired = false }) {
  const of = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate(), input = emptyInput(of), notes = [];
  const shift = settings.shiftWorkers.includes(userId), plan = planFor(settings, userId, roster), closed = new Set(settings.holidays.map(x => x.date)), days = Array.from({ length: of }, (_, i) => addDays(month + '-01', i));
  if (hire?.startsWith(month) && hire > month + '-01') { input.part.days = of - Number(hire.slice(8)) + 1; notes.push(`${hire}에 입사해 ${input.part.days}일치로 나눴습니다. 국민연금과 건강보험은 1일에 들어온 직원이 아니면 다음 달부터 내므로 0으로 뒀습니다. 소득세는 이번 달에 실제로 주는 금액으로 간이세액표를 다시 보세요.`); Object.assign(input.fixed, { pension: 0, health: 0, care: 0 }); input.newcomer = true; }
  if (retired) notes.push('퇴직한 직원입니다. 급여를 줄 날수와 소득세를 직접 고치세요. 남은 연차수당과 퇴직금은 따로 계산해야 합니다.');
  const working = days.filter(d => !hire || d >= hire), off = new Map();
  for (const x of leaves) { off.set(x.work_date, (off.get(x.work_date) ?? 0) + x.minutes); if (x.pay === 'unpaid') input.unpaid += x.minutes; }
  if (input.unpaid) notes.push(`무급휴가 ${hoursText(input.unpaid)}을 뺐습니다. 주휴일까지 빼는지는 취업규칙을 따르세요.`);
  let long = 0, onHoliday = 0, paidHoliday = 0; const usual = shift ? () => null : planFor({ ...settings, holidays: [] }, userId);
  for (const d of working) {
    const w = plan(d);
    if (closed.has(d) && usual(d)) paidHoliday += Math.min(480, workMinutes(usual(d)));
    if (!w) continue;
    const minutes = workMinutes(w); input.work += minutes;
    if (minutes > 480) long += minutes - 480;
    if (shift && closed.has(d)) onHoliday++;
    input.night += Math.min(nightMinutes(clock(w.start), spanMinutes(w), w.breakMinutes), Math.max(0, minutes - (off.get(d) ?? 0)));
  }
  if (profile.kind === 'hour') {
    // 주휴: 한 주 약속한 시간의 5분의 1, 하루 8시간까지. 15시간 미만이면 없다. 일요일마다 한 번으로 센다. 교대 근무자는 근무표의 한 주 평균을 쓴다.
    const own = settings.memberHours.find(x => x.userId === userId) ?? { ...settings.workHours, days: [1, 2, 3, 4, 5] }, week = shift ? input.work * 7 / Math.max(1, working.length) : own.days.length * workMinutes(own);
    if (week >= 900) input.rest = Math.min(480, Math.round(week / 5)) * working.filter(d => new Date(d + 'T00:00:00Z').getUTCDay() === 0).length;
    notes.push(`시급제 근무시간은 ${shift ? '근무표' : '정해진 근무시간'}로 채웠습니다. 실제 출퇴근과 주휴시간을 확인하세요.`);
    // 5명 이상 기관은 일하기로 한 날이 공휴일이면 쉬어도 그날 임금을 준다.
    if (premium && paidHoliday) { input.work += paidHoliday; notes.push(`일하기로 한 날이 공휴일이라 쉰 ${hoursText(paidHoliday)}도 유급으로 넣었습니다.`); }
  } else { input.work = 0; if (long) notes.push(`하루 8시간을 넘는 근무가 ${hoursText(long)} 있습니다. 근로계약의 월급에 들어 있지 않으면 연장 시간에 더하세요.`); }
  if (onHoliday) notes.push(`공휴일에 근무표가 있는 날이 ${onHoliday}일입니다. 휴일을 다른 날로 바꾸기로 하지 않았으면 휴일 시간에 더하세요.`);
  const sum = reports.reduce((n, x) => n + x.minutes, 0);
  const unset = sum && !['pay', 'time_off'].includes(mode) ? sum : 0;
  if (sum && mode !== 'pay') notes.push(mode === 'time_off' ? `초과근무 ${hoursText(sum)}은 보상휴가로 정해 넣지 않았습니다.` : `초과근무 ${hoursText(sum)}의 보상 방식을 정하지 않아 넣지 않았습니다. 근태에서 수당으로 정한 뒤 다시 채우세요.`);
  if (mode === 'pay') {
    const rest = new Map(); let unsure = 0;
    for (const x of reports) {
      const d = x.work_date, start = clock(x.start.slice(11, 16)), length = Math.round((Date.parse(x.end + 'Z') - Date.parse(x.start + 'Z')) / 60000);
      input.night += nightMinutes(start, length, x.break_minutes);
      // 토요일은 대개 휴일이 아니라 쉬는 날이라 연장으로 본다.
      if (closed.has(d) || !shift && !plan(d) && new Date(d + 'T00:00:00Z').getUTCDay() === 0) rest.set(d, (rest.get(d) ?? 0) + x.minutes); else { input.extra += x.minutes; if (!plan(d)) unsure += x.minutes; }
    }
    for (const n of rest.values()) { input.holiday += Math.min(480, n); input.holidayOver += Math.max(0, n - 480); }
    if (sum) notes.push(`승인된 초과근무 ${reports.length}건, ${hoursText(sum)}을 넣었습니다.${rest.size ? ' 공휴일과 일요일에 일한 시간은 휴일로 봤습니다.' : ''}`);
    if (unsure) notes.push(`일하지 않는 날에 일한 ${hoursText(unsure)}은 연장으로 넣었습니다. 그날이 주휴일이나 취업규칙의 휴일이면 휴일 시간으로 옮기세요. 8시간을 넘으면 금액이 달라집니다.`);
  }
  // 확정한 달은 근무시간 설정이 나중에 바뀌어도 흔들리지 않게 신청서에서 온 시간만 견준다.
  input.asked = [mode === 'pay' ? sum : 0, input.unpaid].join();
  return { input, notes, unset };
}
// 근태에서 온 값만 모은 표시. 명세서의 seen과 다르면 초안을 만든 뒤 근태가 바뀐 것이다.
const clockKey = x => JSON.stringify([x.part.days, x.work, x.rest, x.extra, x.night, x.holiday, x.holidayOver, x.unpaid]);

// 요율을 2026년부터 담았으므로 그 전 달은 다루지 않는다.
const validMonth = x => /^20\d\d-(0[1-9]|1[0-2])$/.test(x) && x >= '2026-01';
const latest = (list, month) => list.filter(x => x.from_month <= month).sort((a, b) => a.from_month < b.from_month ? 1 : -1)[0];
const parse = x => x && { ...x, body: JSON.parse(x.body) };
const keeps = m => ['admin', 'finance'].includes(m.role);

export async function payrollData({ all, org, m, user }) {
  return { payroll: { manager: keeps(m), mine: await all(`SELECT s.month,p.pay_day,s.read_at FROM pay_slips s JOIN pay_months p ON p.org_id=s.org_id AND p.month=s.month
    WHERE s.org_id=? AND s.user_id=? AND p.status='confirmed' ORDER BY s.month DESC LIMIT 120`, org, user.id) } };
}

const actions = ['pay_mine', 'pay_read', 'pay_rates_save', 'pay_rates_delete', 'pay_profile_save', 'pay_profile_delete', 'pay_make', 'pay_slip_save', 'pay_slip_delete', 'pay_confirm', 'pay_reopen'];
export async function payrollAction(b, { q, one, all, db, org, m, user, now, uuid, fail, required, result, settings }) {
  if (!actions.includes(b.action)) return null;
  const time = now(), today = new Date(Date.parse(time) + 32400000).toISOString().slice(0, 10);
  const monthOf = (x, label = '달') => validMonth(x) ? x : fail(400, label + '을 확인해 주세요. 급여는 2026년 1월부터 만들 수 있습니다.');
  const int = (x, max, label, min = 0) => Number.isInteger(x) && x >= min && x <= max ? x : fail(400, label + '을(를) 확인해 주세요.');

  // 직원이 보는 자기 명세서. 확정한 달만 보이고 처음 연 때를 남긴다.
  if (b.action === 'pay_mine') {
    const month = monthOf(b.month), slip = await one(`SELECT s.body,s.read_at,p.pay_day,p.changed_at FROM pay_slips s JOIN pay_months p ON p.org_id=s.org_id AND p.month=s.month
      WHERE s.org_id=? AND s.month=? AND s.user_id=? AND p.status='confirmed'`, org, month, user.id);
    if (!slip) fail(404, '확정된 급여명세서가 없습니다.');
    if (!slip.read_at) await q('UPDATE pay_slips SET read_at=? WHERE org_id=? AND month=? AND user_id=? AND read_at IS NULL', time, org, month, user.id).run();
    return result({ month, userId: user.id, pay_day: slip.pay_day, body: JSON.parse(slip.body) });
  }
  if (!keeps(m)) fail(403, '관리자와 회계 담당자만 급여를 다룰 수 있습니다.');
  const allowed = "EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role IN ('admin','finance'))", me = [org, user.id];
  const log = (action, detail) => q('INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,NULL,?,?,? WHERE changes()=1', uuid(), org, user.id, action, detail, time);
  const stale = '다른 직원이 먼저 바꿨거나 이미 확정한 달입니다. 새로고침해 주세요.';
  const nameOf = async id => (await one('SELECT name FROM members WHERE org_id=? AND user_id=?', org, id))?.name ?? fail(404, '기관 직원을 찾을 수 없습니다.');
  const save = async (list, message = stale) => { const [first] = await db.batch(list); if (!first.meta.changes) fail(409, message); return result({ ok: true }); };
  const version = () => int(b.version, 1e9, '최신 상태');
  const rows = async (sql, ...args) => (await all(sql, ...args)).map(parse);

  if (b.action === 'pay_rates_save' || b.action === 'pay_rates_delete') {
    const from = monthOf(b.fromMonth, '적용하는 달');
    if (b.action === 'pay_rates_delete') return save([q(`DELETE FROM pay_rates WHERE org_id=? AND from_month=? AND version=? AND ${allowed}`, org, from, version(), ...me), log('급여 요율 삭제', from)]);
    const r = b.rates ?? {}, rate = (k, label, max = 200000) => int(r[k], max, label);
    const body = { pension: rate('pension', '국민연금 요율'), pensionMin: rate('pensionMin', '국민연금 하한액', 1e8), pensionMax: rate('pensionMax', '국민연금 상한액', 1e8), health: int(r.health, 200000, '건강보험 요율', 1),
      care: rate('care', '장기요양 요율'), employment: rate('employment', '실업급여 요율'), stable: rate('stable', '고용안정 요율'), accident: rate('accident', '산재 요율', 400000), minWage: rate('minWage', '최저시급', 1e6), premium: r.premium === true };
    if (body.care >= body.health) fail(400, '장기요양보험 요율은 건강보험료가 아니라 보수의 몇 %인지 적어 주세요. 예: 0.9448');
    if (body.pensionMax < body.pensionMin) fail(400, '국민연금 상한액이 하한액보다 작습니다.');
    return save([q(`INSERT INTO pay_rates SELECT ?,?,?,1 WHERE ${allowed} AND ?=coalesce((SELECT version FROM pay_rates WHERE org_id=? AND from_month=?),0)
      ON CONFLICT(org_id,from_month) DO UPDATE SET body=excluded.body,version=version+1`, org, from, JSON.stringify(body), ...me, version(), org, from), log('급여 요율 저장', from)]);
  }

  // 이름과 금액으로 된 줄. 금액이 음수면 덜 준 것이다.
  const lines = (list, label, { taxfree = false, ordinary = false, min = 0 } = {}) => {
    if (!Array.isArray(list) || list.length > 15) fail(400, label + '은(는) 15개까지 넣을 수 있습니다.');
    const out = list.map(x => ({ name: required(x?.name, 30, label + ' 이름'), amount: int(x.amount, 1e9, label + ' 금액', min), ...(taxfree ? { taxfree: x.taxfree === true } : {}), ...(ordinary ? { ordinary: x.ordinary === true } : {}) }));
    if (new Set(out.map(x => x.name)).size !== out.length) fail(400, '같은 이름의 ' + label + '이 있습니다.');
    return out;
  };
  if (b.action === 'pay_profile_save' || b.action === 'pay_profile_delete') {
    const userId = required(b.userId, 160, '직원'), from = monthOf(b.fromMonth, '적용하는 달'), name = await nameOf(userId);
    if (b.action === 'pay_profile_delete') return save([q(`DELETE FROM pay_profiles WHERE org_id=? AND user_id=? AND from_month=? AND version=? AND ${allowed}`, org, userId, from, version(), ...me), log('급여 기준 삭제', name + ' · ' + from)]);
    const p = b.profile ?? {}, own = (x, label) => x === null || x === undefined ? null : int(x, 1e9, label);
    if (!['month', 'hour'].includes(p.kind)) fail(400, '월급과 시급 가운데 골라 주세요.');
    const body = { kind: p.kind, base: int(p.base, 1e9, p.kind === 'hour' ? '시급' : '기본급', 1), hours: typeof p.hours === 'number' && p.hours >= 1 && p.hours <= 300 && Number.isInteger(p.hours * 100) ? p.hours : fail(400, '월 기준시간을 확인해 주세요.'),
      items: lines(p.items, '수당', { taxfree: true, ordinary: true }), pension: p.pension === true, pensionBase: own(p.pensionBase, '기준소득월액'), health: p.health === true, healthBase: own(p.healthBase, '보수월액'),
      employment: p.employment === true, tax: int(p.tax, 1e9, '소득세'), cuts: lines(p.cuts, '공제') };
    return save([q(`INSERT INTO pay_profiles SELECT ?,?,?,?,1 WHERE ${allowed} AND ?=coalesce((SELECT version FROM pay_profiles WHERE org_id=? AND user_id=? AND from_month=?),0)
      ON CONFLICT(org_id,user_id,from_month) DO UPDATE SET body=excluded.body,version=version+1`, org, userId, from, JSON.stringify(body), ...me, version(), org, userId, from), log('급여 기준 저장', name + ' · ' + from)]);
  }

  const month = monthOf(b.month);
  if (month > addDays(today.slice(0, 7) + '-28', 7).slice(0, 7)) fail(400, '다음 달까지만 만들 수 있습니다.');
  const [rateRows, profileRows, slips, members, hires, state] = await Promise.all([
    rows('SELECT from_month,body,version FROM pay_rates WHERE org_id=? ORDER BY from_month DESC', org), rows('SELECT user_id,from_month,body,version FROM pay_profiles WHERE org_id=? ORDER BY from_month DESC', org),
    rows('SELECT user_id,input,body,version,read_at FROM pay_slips WHERE org_id=? AND month=?', org, month), all('SELECT user_id,name,role FROM members WHERE org_id=? ORDER BY name,user_id', org),
    all('SELECT user_id,hire_date FROM member_hires WHERE org_id=?', org), one('SELECT status,pay_day,version,actor_id,changed_at,reason FROM pay_months WHERE org_id=? AND month=?', org, month)]);
  for (const x of slips) x.input = JSON.parse(x.input);
  const rates = latest(rateRows, month)?.body, profileOf = id => latest(profileRows.filter(x => x.user_id === id), month)?.body, slipOf = id => slips.find(x => x.user_id === id), hireOf = id => hires.find(x => x.user_id === id)?.hire_date;
  const names = new Map(members.map(x => [x.user_id, x.name])), open = state?.status !== 'confirmed';
  // 저장한 뒤 기준이나 요율이 바뀐 명세서. 확정한 달은 그때 금액을 지킨다.
  const changed = x => open && (!rates || !profileOf(x.user_id) || JSON.stringify(computeSlip(profileOf(x.user_id), rates, x.input)) !== JSON.stringify(x.body));

  const suggest = async (only, month) => {
    const last = addDays(addDays(month + '-28', 7).slice(0, 7) + '-01', -1), at = id => latest(profileRows.filter(x => x.user_id === id), month)?.body, premium = latest(rateRows, month)?.body.premium;
    const [requests, modes, roster] = await Promise.all([
      all(`SELECT h.user_id,h.type,h.work_date,h.start,h.end,h.break_minutes,h.minutes,t.pay FROM hr_requests h JOIN documents d ON d.org_id=h.org_id AND d.id=h.doc_id LEFT JOIN leave_details t ON t.org_id=h.org_id AND t.doc_id=h.doc_id
        WHERE h.org_id=? AND h.work_date BETWEEN ? AND ? AND h.type IN ('report','leave') AND d.status='approved' AND ${notCancelled('h')} ORDER BY h.work_date,h.start`, org, month + '-01', last),
      all('SELECT user_id,mode FROM overtime_modes WHERE org_id=? AND month=?', org, month), all('SELECT user_id,work_date,shift_id FROM work_rosters WHERE org_id=? AND work_date BETWEEN ? AND ?', org, month + '-01', last)]);
    return new Map(only.filter(at).map(id => [id, suggestInput({ month, userId: id, settings, profile: at(id), premium, retired: members.find(x => x.user_id === id)?.role === 'retired', hire: hireOf(id), mode: modes.find(x => x.user_id === id)?.mode,
      reports: requests.filter(x => x.user_id === id && x.type === 'report'), leaves: requests.filter(x => x.user_id === id && x.type === 'leave'), roster: new Map(roster.filter(x => x.user_id === id).map(x => [x.work_date, x.shift_id])) })]));
  };

  // 저장한 뒤 근태가 바뀐 명세서.
  const drifted = (x, found) => found.has(x.user_id) && x.input.seen !== clockKey(found.get(x.user_id).input);
  const moved = (x, found) => found.has(x.user_id) && x.input.asked !== found.get(x.user_id).input.asked;
  if (b.action === 'pay_read') {
    const listed = members.filter(x => x.role !== 'retired' || slipOf(x.user_id) || profileOf(x.user_id)), found = await suggest(listed.map(x => x.user_id), month);
    // 지난달을 확정한 뒤 승인된 초과근무는 어디에도 들어가지 않으므로 이번 달 화면에서 알린다.
    const prior = addDays(month + '-01', -1).slice(0, 7), before = await rows("SELECT s.user_id,s.input,s.body,p.status FROM pay_slips s JOIN pay_months p ON p.org_id=s.org_id AND p.month=s.month WHERE s.org_id=? AND s.month=?", org, prior);
    for (const x of before) x.input = JSON.parse(x.input);
    const late = before.length && before[0].status === 'confirmed' ? await suggest(before.map(x => x.user_id), prior) : new Map(), waiting = await all(`SELECT DISTINCT h.user_id FROM hr_requests h JOIN documents d ON d.org_id=h.org_id AND d.id=h.doc_id WHERE h.org_id=? AND substr(h.work_date,1,7)=? AND h.type IN ('report','leave') AND d.status='pending'`, org, month);
    const closing = await one('SELECT status FROM hr_month_closures WHERE org_id=? AND month=?', org, month);
    return result({ month, today, state: state ?? { status: 'none', pay_day: '', version: 0 }, hrClosed: closing?.status === 'closed', rates: rateRows, rate: latest(rateRows, month)?.from_month ?? null, suggested: suggestRates(month), profiles: profileRows,
      people: listed.map(x => { const slip = slipOf(x.user_id), tip = found.get(x.user_id); return { user_id: x.user_id, name: x.name, retired: x.role === 'retired', hire: hireOf(x.user_id) ?? null, slip: slip ? { ...slip, changed: changed(slip), drift: (open ? drifted : moved)(slip, found) } : null, lateDrift: before.some(y => y.user_id === x.user_id && moved(y, late)), paidBefore: before.some(y => y.user_id === x.user_id), waiting: waiting.some(y => y.user_id === x.user_id), suggestion: tip ? { ...tip, seen: clockKey(tip.input) } : null }; }) });
  }

  const draft = "EXISTS(SELECT 1 FROM pay_months WHERE org_id=? AND month=? AND status='draft')", bump = q("UPDATE pay_months SET version=version+1,actor_id=?,changed_at=? WHERE org_id=? AND month=? AND status='draft' AND changes()=1", user.id, time, org, month);
  const slipBody = (id, input) => computeSlip(profileOf(id) ?? fail(400, (names.get(id) ?? '직원') + '의 급여 기준을 먼저 넣어 주세요.'), rates, input);
  if (['pay_make', 'pay_slip_save'].includes(b.action) && !rates) fail(400, '이 달에 쓸 4대보험 요율을 먼저 저장해 주세요.');

  // 초안 만들기. 이미 있는 명세서는 넣어 둔 값을 지키고 바뀐 기준으로 다시 계산한다.
  if (b.action === 'pay_make') {
    const payDay = required(b.payDay, 10, '급여 지급일');
    if (!/^20\d\d-\d\d-\d\d$/.test(payDay) || Number.isNaN(Date.parse(payDay + 'T00:00:00Z')) || new Date(payDay + 'T00:00:00Z').toISOString().slice(0, 10) !== payDay || payDay < month + '-01' || payDay > addDays(month + '-01', 92)) fail(400, '급여 지급일을 확인해 주세요. 그 달이나 그다음 두 달 안의 날이어야 합니다.');
    const include = Array.isArray(b.include) ? b.include : [], fresh = members.filter(x => (x.role !== 'retired' || include.includes(x.user_id)) && profileOf(x.user_id) && !slipOf(x.user_id) && !(hireOf(x.user_id)?.slice(0, 7) > month)).map(x => x.user_id), found = await suggest([...fresh, ...slips.map(x => x.user_id)], month);
    if (!fresh.length && !slips.length) fail(400, '급여 기준을 넣은 직원이 없습니다. 직원별 급여 기준을 먼저 넣어 주세요.');
    // 시간을 손으로 고치지 않은 명세서는 바뀐 근태를 따라간다. 고친 것은 두고 화면에서 알린다.
    const filled = (id, old) => { const tip = found.get(id)?.input; return !tip || old && old.seen !== clockKey(old) ? old : { ...tip, ...(old ? { adds: old.adds, cuts: old.cuts, fixed: tip.newcomer === old.newcomer ? old.fixed : { ...old.fixed, pension: tip.fixed.pension, health: tip.fixed.health, care: tip.fixed.care } } : {}), seen: clockKey(tip) }; };
    const write = [...slips.filter(x => changed(x) || drifted(x, found)).map(x => [x.user_id, filled(x.user_id, x.input), x.version]), ...fresh.map(id => [id, filled(id), 0])];
    return save([q(`INSERT INTO pay_months(org_id,month,status,pay_day,version,actor_id,changed_at,reason) SELECT ?,?,'draft',?,1,?,?,'' WHERE ${allowed} AND ?=coalesce((SELECT version FROM pay_months WHERE org_id=? AND month=?),0)
        AND coalesce((SELECT status FROM pay_months WHERE org_id=? AND month=?),'draft')='draft' ON CONFLICT(org_id,month) DO UPDATE SET pay_day=excluded.pay_day,version=version+1,actor_id=excluded.actor_id,changed_at=excluded.changed_at`,
    org, month, payDay, user.id, time, ...me, version(), org, month, org, month), log('급여 초안 만들기', month),
    ...write.map(([id, input, old]) => q(`INSERT INTO pay_slips(org_id,month,user_id,input,body,version) SELECT ?,?,?,?,?,1 WHERE EXISTS(SELECT 1 FROM pay_months WHERE org_id=? AND month=? AND version=? AND status='draft')
        AND ?=coalesce((SELECT version FROM pay_slips WHERE org_id=? AND month=? AND user_id=?),0)
      ON CONFLICT(org_id,month,user_id) DO UPDATE SET input=excluded.input,body=excluded.body,version=version+1`, org, month, id, JSON.stringify(input), JSON.stringify(slipBody(id, input)), org, month, b.version + 1, old, org, month, id))]);
  }

  if (b.action === 'pay_slip_save' || b.action === 'pay_slip_delete') {
    const userId = required(b.userId, 160, '직원'), name = await nameOf(userId);
    if (b.action === 'pay_slip_delete') return save([q(`DELETE FROM pay_slips WHERE org_id=? AND month=? AND user_id=? AND version=? AND ${allowed} AND ${draft}`, org, month, userId, version(), ...me, org, month), bump, log('급여명세서 초안 삭제', name + ' · ' + month)]);
    const x = b.input ?? {}, minutes = (k, label) => int(x[k], 44640, label + ' 시간'), of = emptyInput(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()).part.of;
    const fixed = Object.fromEntries(Object.entries(cutNames).map(([k, label]) => [k, x.fixed?.[k] === null || x.fixed?.[k] === undefined ? null : int(x.fixed[k], 1e9, label)]));
    const input = { part: { days: int(x.part?.days, of, '일한 날수'), of }, work: minutes('work', '근무'), rest: minutes('rest', '주휴'), extra: minutes('extra', '연장'), night: minutes('night', '야간'), holiday: minutes('holiday', '휴일'), holidayOver: minutes('holidayOver', '휴일 8시간 초과'), unpaid: minutes('unpaid', '무급휴가'),
      adds: lines(x.adds, '이번 달 수당', { taxfree: true, min: -1e9 }), cuts: lines(x.cuts, '이번 달 공제', { min: -1e9 }), fixed };
    // 담당자가 지금 근태 값을 보고 저장한 것으로 남긴다. 화면이 보여 준 값(seen)과 다르면 그대로 두어 다시 알린다.
    // 시간을 고치지 않고 저장했으면 바뀐 근태를 모르고 지나친 것일 수 있어, 맞다고 표시한 때만 넘어간다.
    const old = slipOf(userId)?.input, tip = (await suggest([userId], month)).get(userId)?.input, read = tip && b.seen === clockKey(tip) && (!old || b.keepTimes === true || clockKey(old) !== clockKey(input));
    Object.assign(input, read ? { seen: b.seen, asked: tip.asked } : { seen: old?.seen ?? '', asked: old?.asked ?? '' }, x.newcomer === true ? { newcomer: true } : {});
    return save([q(`INSERT INTO pay_slips(org_id,month,user_id,input,body,version) SELECT ?,?,?,?,?,1 WHERE ${allowed} AND ${draft} AND ?=coalesce((SELECT version FROM pay_slips WHERE org_id=? AND month=? AND user_id=?),0)
      ON CONFLICT(org_id,month,user_id) DO UPDATE SET input=excluded.input,body=excluded.body,version=version+1`, org, month, userId, JSON.stringify(input), JSON.stringify(slipBody(userId, input)), ...me, org, month, version(), org, month, userId), bump, log('급여명세서 저장', name + ' · ' + month)]);
  }

  if (b.action === 'pay_confirm') {
    if (!slips.length) fail(400, '먼저 급여 초안을 만들어 주세요.');
    const wrong = slips.find(x => x.body.net < 0); if (wrong) fail(400, names.get(wrong.user_id) + '의 공제가 지급액보다 많습니다. 고친 뒤 확정해 주세요.');
    if (open && slips.some(changed)) fail(409, '저장한 뒤 급여 기준이나 요율이 바뀐 직원이 있습니다. 다시 계산을 눌러 확인한 뒤 확정해 주세요.');
    if (open) { const found = await suggest(slips.map(x => x.user_id), month), first = slips.find(x => drifted(x, found)); if (first) fail(409, names.get(first.user_id) + '의 근태가 초안을 만든 뒤 바뀌었습니다. 다시 계산을 누르거나, 고치기에서 확인하고 저장해 주세요.'); }
    const mark = "(SELECT count(*)||'-'||total(version) FROM pay_profiles WHERE org_id=?)||'/'||(SELECT count(*)||'-'||total(version) FROM pay_rates WHERE org_id=?)", tally = list => list.length + '-' + list.reduce((n, x) => n + x.version, 0).toFixed(1);
    return save([q(`UPDATE pay_months SET status='confirmed',version=version+1,actor_id=?,changed_at=?,reason='' WHERE org_id=? AND month=? AND status='draft' AND version=? AND ${allowed} AND ${mark}=?`, user.id, time, org, month, version(), ...me, org, org, tally(profileRows) + '/' + tally(rateRows)), log('급여 확정', month)]);
  }
  // 다시 열면 직원에게 보이지 않는다. 다시 확정하면 새로 알린다.
  if (m.role !== 'admin') fail(403, '확정한 급여는 기관 관리자만 다시 열 수 있습니다.');
  const reason = required(b.reason, 300, '다시 여는 까닭');
  return save([q(`UPDATE pay_months SET status='draft',version=version+1,actor_id=?,changed_at=?,reason=? WHERE org_id=? AND month=? AND status='confirmed' AND version=? AND EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role='admin')`, user.id, time, reason, org, month, version(), ...me),
    log('급여 확정 풀기', month + ' · ' + reason), q("UPDATE pay_slips SET read_at=NULL WHERE org_id=? AND month=? AND EXISTS(SELECT 1 FROM pay_months WHERE org_id=? AND month=? AND status='draft')", org, month, org, month)]);
}
