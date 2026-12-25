// 1주 근무시간 추정. 근로기준법 제50조(1주 40시간)와 제53조(연장 1주 12시간)를 넘기 전에 알리는 용도이며
// 법정 근로시간이나 수당을 확정하지 않는다. 한 주는 월요일부터 일요일까지로 본다.
import { loadOrgSettings } from './org-settings.mjs';

export const WEEK_LIMIT = 52 * 60;
const dayMs = 86400000, kstOffset = 32400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const kst = local => Date.parse(local + ':00+09:00');
const addDays = (day, n) => iso(Date.parse(day + 'T00:00:00Z') + n * dayMs);
export const weekStart = day => addDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
// 제54조의 최소 휴게에 맞춰 뺀다. 실제로 더 쉬었다면 근무시간은 이보다 짧다.
const breakFor = (stay, usual) => stay >= 540 ? usual : stay >= 270 ? Math.min(30, usual) : 0;
const live = x => ['pending', 'approved'].includes(x.status);

// attendance, requests: 한 사람의 그 주 기록. recorded는 지금까지, expected는 남은 평일과 신청한 초과근무까지 더한 값(분).
// 교대 근무자(shift)는 정해진 요일과 시각이 없으므로 기록과 신청한 초과근무만 센다. 앞으로 설 근무는 알 수 없다.
export function weekLoad({ start, now, workHours, attendance, requests, shift = false }) {
  const today = iso(now + kstOffset), usual = workHours.breakMinutes;
  const done = { spans: [], minutes: 0 }, plan = { spans: [], minutes: 0 };
  const add = (sum, from, to, less = 0) => {
    if (to <= from) return;
    const stay = (to - from) / 60000;
    sum.spans.push([from, to]);
    sum.minutes += Math.max(0, stay - breakFor(stay, usual) - less);
  };
  for (let i = 0; i < 7; i++) {
    const day = addDays(start, i), opens = kst(day + 'T' + workHours.start), closes = kst(day + 'T' + workHours.end);
    const clock = attendance.find(x => x.work_date === day), off = requests.filter(x => x.type === 'leave' && live(x) && x.start.startsWith(day));
    const leave = off.reduce((n, x) => n + x.minutes, 0);
    if (clock) {
      const from = Date.parse(clock.check_in);
      if (clock.check_out) { const to = Date.parse(clock.check_out); add(done, from, to); add(plan, from, to); }
      // 퇴근을 누르지 않고 16시간이 지나면 잊은 것으로 보고 정해진 퇴근 시각까지만 센다. 그 전에는 야간 근무일 수 있다.
      // 교대 근무는 24시간까지 이어질 수 있어 그 뒤에 잊은 것으로 보고, 하루 근무 길이만큼만 센다.
      else if (now - from > (shift ? 24 : 16) * 3600000) { const to = shift ? from + closes - opens : closes; add(done, from, to); add(plan, from, to); }
      else { add(done, from, now); add(plan, from, Math.max(now, leave || shift ? now : closes)); }
    } else if (!shift && i < 5 && day >= today && now < closes) add(plan, opens, closes, leave);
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
      WHERE x.org_id=? AND x.work_date BETWEEN ? AND ? AND d.status IN ('pending','approved')${who}`, org, start, end, ...args),
  ]);
}

// 이번 주 현황. 관리자는 모두, 직원은 본인 것만 본다.
export async function currentWeek({ all, one, org, m, user }) {
  const now = Date.now(), start = weekStart(iso(now + kstOffset)), admin = m.role === 'admin';
  const { settings } = await loadOrgSettings({ one, org });
  const [attendance, requests] = await weekRecords(all, org, start, admin ? null : user.id);
  const people = admin ? (await all("SELECT user_id FROM members WHERE org_id=? AND role<>'retired'", org)).map(x => x.user_id) : [user.id];
  const mine = (rows, id) => rows.filter(x => x.user_id === id);
  return { start, end: addDays(start, 6), limit: WEEK_LIMIT, rows: people.map(id => ({ user_id: id, shift: settings.shiftWorkers.includes(id),
    ...weekLoad({ start, now, shift: settings.shiftWorkers.includes(id), workHours: settings.workHours, attendance: mine(attendance, id), requests: mine(requests, id) }) })) };
}

// 초과근무를 신청하면 그 주가 몇 분이 되는지. 교대 근무자는 남은 근무를 알 수 없어 적지 않는다(부르는 쪽에서 거른다).
export async function weekForecast({ all, org, userId, day, workHours, extra }) {
  const start = weekStart(day), [attendance, requests] = await weekRecords(all, org, start, userId);
  return weekLoad({ start, now: Date.now(), workHours, attendance, requests: [...requests, { ...extra, status: 'pending' }] }).expected;
}
