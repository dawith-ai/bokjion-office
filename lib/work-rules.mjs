// 기관이 직접 정하는 근무 규칙: 근무조, 직원별 근무시간, 쉬는 날, 주간 한도, 연차 기준. 여기에는 DB를 보지 않는 규칙만 둔다.
const dayMs = 86400000;
const clock = x => typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? Number(x.slice(0, 2)) * 60 + Number(x.slice(3)) : NaN;
const intIn = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;
const keys = (x, list) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === list.length && list.every(k => Object.hasOwn(x, k));
const unique = list => new Set(list).size === list.length;
const plain = (x, max) => typeof x === 'string' && x.trim().length >= 1 && x.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(x);
export const validDay = x => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(x + 'T00:00:00Z'))
  && new Date(x + 'T00:00:00Z').toISOString().slice(0, 10) === x;
export const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * dayMs).toISOString().slice(0, 10);

// 끝이 시작보다 이르거나 같으면 다음 날 끝난다. 같으면 24시간 근무다.
export const spanMinutes = ({ start, end }) => { const n = clock(end) - clock(start); return n > 0 ? n : n + 1440; };
export const workMinutes = x => spanMinutes(x) - x.breakMinutes;

export const workRuleDefaults = () => ({
  shifts: [], memberHours: [], holidays: [],
  workLimit: { on: true, hours: 52, warnHours: 4 },
  leaveRule: { basis: 'fiscal', extraDays: 0 },
  // 연차를 깎지 않는 휴가. 며칠을 주는지는 기관 규정마다 달라 한도 없이 시작한다.
  leaveTypes: [['sick', '병가'], ['family', '경조휴가'], ['public', '공가'], ['care', '가족돌봄휴가'], ['reward', '보상휴가']]
    .map(([id, name]) => ({ id, name, pay: '', limitDays: 0, note: '' })),
});

export function normalizeWorkRules(input, check, fail) {
  const { shifts, memberHours, holidays, workLimit, leaveRule, leaveTypes } = input;
  const times = x => Number.isFinite(clock(x.start)) && Number.isFinite(clock(x.end)) && intIn(x.breakMinutes, 0, 720) && workMinutes(x) >= 30;
  check(Array.isArray(shifts) && shifts.length <= 8 && shifts.every(x => keys(x, ['id', 'name', 'start', 'end', 'breakMinutes'])
    && typeof x.id === 'string' && /^[a-z0-9-]{1,40}$/.test(x.id) && plain(x.name, 10) && times(x)) && unique(shifts.map(x => x.id)), '근무조', fail);
  if (!unique(shifts.map(x => x.name.trim()))) fail(400, '같은 이름의 근무조가 있습니다.');
  check(Array.isArray(memberHours) && memberHours.length <= 300 && memberHours.every(x => keys(x, ['userId', 'days', 'start', 'end', 'breakMinutes'])
    && typeof x.userId === 'string' && x.userId.length > 0 && x.userId.length <= 160 && times(x) && clock(x.end) > clock(x.start)
    && Array.isArray(x.days) && x.days.length >= 1 && x.days.length <= 7 && x.days.every(d => intIn(d, 1, 7)) && unique(x.days))
    && unique(memberHours.map(x => x.userId)), '직원별 근무시간', fail);
  check(Array.isArray(holidays) && holidays.length <= 200 && holidays.every(x => keys(x, ['date', 'name']) && validDay(x.date) && plain(x.name, 30))
    && unique(holidays.map(x => x.date)), '쉬는 날', fail);
  check(keys(workLimit, ['on', 'hours', 'warnHours']) && typeof workLimit.on === 'boolean' && intIn(workLimit.hours, 10, 52)
    && intIn(workLimit.warnHours, 0, 12) && workLimit.warnHours < workLimit.hours, '주간 한도', fail);
  check(keys(leaveRule, ['basis', 'extraDays']) && ['fiscal', 'hire'].includes(leaveRule.basis)
    && typeof leaveRule.extraDays === 'number' && intIn(leaveRule.extraDays * 2, 0, 30), '연차 기준', fail);
  check(Array.isArray(leaveTypes) && leaveTypes.length <= 15 && leaveTypes.every(x => keys(x, ['id', 'name', 'pay', 'limitDays', 'note'])
    && typeof x.id === 'string' && /^[a-z0-9-]{1,40}$/.test(x.id) && plain(x.name, 20) && ['', 'paid', 'unpaid'].includes(x.pay)
    && typeof x.limitDays === 'number' && intIn(x.limitDays * 2, 0, 732) && (x.note === '' || plain(x.note, 100))) && unique(leaveTypes.map(x => x.id)), '휴가 종류', fail);
  if (leaveTypes.some(x => /연차/.test(x.name))) fail(400, '연차는 따로 계산하므로 휴가 종류에 넣지 않습니다.');
  if (!unique(leaveTypes.map(x => x.name.replace(/\s/g, '')))) fail(400, '같은 이름의 휴가 종류가 있습니다.');
  return {
    shifts: shifts.map(({ id, name, start, end, breakMinutes }) => ({ id, name: name.trim(), start, end, breakMinutes })),
    memberHours: memberHours.map(({ userId, days, start, end, breakMinutes }) => ({ userId, days: [...days].sort(), start, end, breakMinutes })),
    holidays: holidays.map(({ date, name }) => ({ date, name: name.trim() })).sort((a, b) => a.date < b.date ? -1 : 1),
    workLimit: { on: workLimit.on, hours: workLimit.hours, warnHours: workLimit.warnHours },
    leaveRule: { basis: leaveRule.basis, extraDays: leaveRule.extraDays },
    leaveTypes: leaveTypes.map(({ id, name, pay, limitDays, note }) => ({ id, name: name.trim(), pay, limitDays, note: note.trim() })),
  };
}

// 이 직원이 그날 일하기로 한 시간. 쉬는 날이면 null. roster는 날짜 → 근무조 번호.
export function planFor(settings, userId, roster = new Map()) {
  if (settings.shiftWorkers.includes(userId)) return day => settings.shifts.find(s => s.id === roster.get(day)) ?? null;
  const own = settings.memberHours.find(x => x.userId === userId), days = own?.days ?? [1, 2, 3, 4, 5];
  const closed = new Set(settings.holidays.map(x => x.date));
  return day => closed.has(day) || !days.includes(new Date(day + 'T00:00:00Z').getUTCDay() || 7) ? null : own ?? settings.workHours;
}

// ---- 연차 ----
// 입사일 기준이면 입사일부터 1년을 한 해로 보고, 그 해가 시작한 연도로 부른다. 입사일을 모르면 1월 1일 기준이다.
export const leaveYearOf = (day, hire, basis) => Number(day.slice(0, 4)) - (basis === 'hire' && hire && day.slice(5) < hire.slice(5) ? 1 : 0);
// hr_requests h에 붙여 쓰는 같은 규칙의 SQL.
export const leaveYearJoin = `LEFT JOIN member_hires lh ON lh.org_id=h.org_id AND lh.user_id=h.user_id AND EXISTS(SELECT 1 FROM org_settings ls
  WHERE ls.org_id=h.org_id AND CASE WHEN json_valid(ls.body) THEN json_extract(ls.body,'$.leaveRule.basis')='hire' ELSE 0 END)`;
export const leaveYearSql = `(CAST(substr(h.work_date,1,4) AS INTEGER)-(lh.hire_date IS NOT NULL AND substr(h.work_date,6)<substr(lh.hire_date,6)))`;

// 하루 연차에 해당하는 분. 짧게 일하는 직원은 시행령 별표 2의 식(일수 × 본인 주 시간 ÷ 전일제 주 시간 × 8시간)을 따른다.
// 전일제는 기관 근무시간으로 주 5일 일한다고 본다. 1주 15시간 미만이면 0이다.
export function leaveDayMinutes(settings, userId) {
  const full = Math.min(480, workMinutes(settings.workHours));
  const own = !settings.shiftWorkers.includes(userId) && settings.memberHours.find(x => x.userId === userId);
  if (!own) return { perDay: full, partTime: false };
  const week = own.days.length * Math.min(480, workMinutes(own));
  return week >= full * 5 ? { perDay: full, partTime: false } : { perDay: week < 900 ? 0 : Math.min(full, week * 480 / (full * 5)), partTime: true };
}

// 휴가 종류의 한도를 셀 때 하루로 보는 분. 이 직원이 하루에 일하는 시간이다.
export const ownDayMinutes = (settings, userId) =>
  workMinutes(!settings.shiftWorkers.includes(userId) && settings.memberHours.find(x => x.userId === userId) || settings.workHours);
