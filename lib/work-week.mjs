// 1주 근무시간 추정. 근로기준법 제50조(1주 40시간)와 제53조(연장 1주 12시간)를 넘기 전에 알리는 용도이며
// 법정 근로시간이나 수당을 확정하지 않는다. 한 주는 월요일부터 일요일까지로 본다.
import { loadOrgSettings } from './org-settings.mjs';
import { addDays, planFor, spanMinutes } from './work-rules.mjs';
import { notCancelled } from './leave-types.mjs';
import { rosterRows } from './work-roster.mjs';

const kstOffset = 32400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const kst = local => Date.parse(local + ':00+09:00');
export const weekStart = day => addDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
// 제54조의 최소 휴게에 맞춰 뺀다. 실제로 더 쉬었다면 근무시간은 이보다 짧다.
// 근무조나 직원별 시간은 정한 휴게를 그대로 빼되, 정한 시간보다 훨씬 짧게 일했으면 최소 휴게만 뺀다.
const breakFor = (stay, hours, own) => own && stay >= spanMinutes(hours) * .9 ? hours.breakMinutes
  : stay >= 540 ? Math.min(hours.breakMinutes, own ? 60 : 240) : stay >= 270 ? Math.min(30, hours.breakMinutes) : 0;
const live = x => ['pending', 'approved'].includes(x.status);
const weekdays = workHours => day => [0, 6].includes(new Date(day + 'T00:00:00Z').getUTCDay()) ? null : workHours;

// attendance, requests: 한 사람의 그 주 기록. recorded는 지금까지, expected는 남은 근무일과 신청한 초과근무까지 더한 값(분).
// planOf(날짜)는 그날 일하기로 한 시간이다. 교대 근무자(shift)는 근무표에 적힌 날만 센다.
export function weekLoad({ start, now, workHours, attendance, requests, shift = false, planOf = shift ? () => null : weekdays(workHours) }) {
  const done = { spans: [], minutes: 0 }, plan = { spans: [], minutes: 0 };
  for (let i = 0; i < 7; i++) {
    const day = addDays(start, i), set = planOf(day), hours = set ?? workHours, own = !!set && set !== workHours;
    const opens = kst(day + 'T' + hours.start), closes = opens + spanMinutes(hours) * 60000;
    const add = (sum, from, to, less = 0) => {
      if (to <= from) return;
      const stay = (to - from) / 60000;
      sum.spans.push([from, to]);
      sum.minutes += Math.max(0, stay - breakFor(stay, hours, own) - less);
    };
    const clock = attendance.find(x => x.work_date === day), off = requests.filter(x => x.type === 'leave' && live(x) && x.start.startsWith(day));
    const leave = off.reduce((n, x) => n + x.minutes, 0);
    if (clock) {
      const from = Date.parse(clock.check_in);
      if (clock.check_out) { const to = Date.parse(clock.check_out); add(done, from, to); add(plan, from, to); }
      // 퇴근을 누르지 않고 16시간이 지나면 잊은 것으로 보고 정해진 퇴근 시각까지만 센다. 그 전에는 야간 근무일 수 있다.
      // 교대 근무는 24시간까지 이어질 수 있어 그 뒤에 잊은 것으로 본다. 근무표에 없는 날이면 하루 근무 길이만큼만 센다.
      else if (now - from > (shift ? 26 : 16) * 3600000) { const to = shift && !set ? from + closes - opens : closes; add(done, from, to); add(plan, from, to); }
      else { add(done, from, now); add(plan, from, Math.max(now, leave || !set ? now : closes)); }
    } else if (set && now < closes) add(plan, opens, closes, leave);
  }
  // 결과보고를 올렸으면 신청 대신 실제 시간을 센다. 출퇴근 기록과 겹치는 부분은 두 번 세지 않는다.
  const reported = new Set(requests.filter(x => x.type === 'report' && live(x)).map(x => x.parent_id));
  const overtime = requests.filter(x => live(x) && (x.type === 'report' || x.type === 'overtime' && !reported.has(x.id)));
  const extra = (sum, x) => {
    const from = kst(x.start), to = kst(x.end), length = to - from;
    const inside = sum.spans.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0);
    return length > 0 ? x.minutes * Math.max(0, length - inside) / length : 0;
  };
  const total = (sum, list) => Math.round(sum.minutes + list.reduce((n, x) => n + extra(sum, x), 0));
  return { recorded: total(done, overtime.filter(x => kst(x.end) <= now)), expected: total(plan, overtime) };
}

async function weekRecords(all, org, start, userId) {
  const end = addDays(start, 6), who = userId ? ' AND x.user_id=?' : '', args = userId ? [userId] : [];
  return Promise.all([
    all(`SELECT x.user_id,x.work_date,x.check_in,x.check_out FROM attendance x WHERE x.org_id=? AND x.work_date BETWEEN ? AND ?${who}`, org, start, end, ...args),
    all(`SELECT x.id,x.user_id,x.type,x.start,x.end,x.minutes,x.parent_id,d.status FROM hr_requests x
      JOIN documents d ON d.id=x.doc_id AND d.org_id=x.org_id
      WHERE x.org_id=? AND x.work_date BETWEEN ? AND ? AND d.status IN ('pending','approved') AND ${notCancelled('x')}${who}`, org, start, end, ...args),
  ]);
}

const rosterOf = (rows, id) => new Map(rows.filter(x => x.user_id === id).map(x => [x.work_date, x.shift_id]));

// 이번 주 현황. 관리자는 모두, 직원은 본인 것만 본다.
export async function currentWeek({ all, one, org, m, user }) {
  const now = Date.now(), start = weekStart(iso(now + kstOffset)), end = addDays(start, 6), admin = m.role === 'admin', only = admin ? null : user.id;
  const { settings } = await loadOrgSettings({ one, org });
  const [[attendance, requests], roster] = await Promise.all([weekRecords(all, org, start, only), rosterRows(all, org, start, end, only)]);
  const people = admin ? (await all("SELECT user_id FROM members WHERE org_id=? AND role<>'retired'", org)).map(x => x.user_id) : [user.id];
  const mine = (rows, id) => rows.filter(x => x.user_id === id), { on, hours, warnHours } = settings.workLimit;
  return { start, end, on, limit: hours * 60, warn: warnHours * 60, rows: people.map(id => {
    const shift = settings.shiftWorkers.includes(id), days = rosterOf(roster, id);
    return { user_id: id, shift, rostered: days.size > 0, ...weekLoad({ start, now, workHours: settings.workHours, shift,
      planOf: planFor(settings, id, days), attendance: mine(attendance, id), requests: mine(requests, id) }) };
  }) };
}

// 초과근무를 신청하면 그 주가 몇 분이 되는지. 알림을 껐거나, 근무표가 없는 교대 근무자라 알 수 없으면 null이다.
export async function weekForecast({ all, org, userId, day, settings, extra }) {
  const start = weekStart(day), shift = settings.shiftWorkers.includes(userId);
  if (!settings.workLimit.on) return null;
  const [[attendance, requests], roster] = await Promise.all([weekRecords(all, org, start, userId), rosterRows(all, org, start, addDays(start, 6), userId)]);
  if (shift && !roster.length) return null;
  return weekLoad({ start, now: Date.now(), workHours: settings.workHours, shift, planOf: planFor(settings, userId, rosterOf(roster, userId)),
    attendance, requests: [...requests, { ...extra, status: 'pending' }] }).expected;
}
