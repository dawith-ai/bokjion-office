// 입사일로 연차를 계산해 부여한다. 근로기준법 제60조: 1년 미만은 한 달에 1일(최대 11일), 1년 뒤 15일,
// 그 뒤 2년마다 1일을 더해 25일까지. 연차를 해마다 관리하므로 회계연도(1월 1일) 기준으로 센다.
// 출근율 80%와 개근은 지켰다고 보고, 짧은 시간 근무자의 비례 계산은 하지 않는다. 다르면 직접 고친다.
import { usedLeave } from './hr-advanced.mjs';
import { loadOrgSettings } from './org-settings.mjs';

const utc = day => Date.parse(day + 'T00:00:00Z');
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const koreaDay = () => iso(Date.now() + 32400000);
const validDay = x => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) && Number.isFinite(utc(x)) && iso(utc(x)) === x;

// n개월을 채운 다음 날. 1월 31일 입사처럼 같은 날짜가 없는 달이면 그다음 달 1일이다.
function monthsAfter(day, n) {
  const [y, m, d] = day.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(d > last ? Date.UTC(y, m + n, 1) : Date.UTC(y, m - 1 + n, d));
}

// 그해에 생기는 연차 일수. 올해라면 오늘까지 생긴 만큼만 센다.
export function leaveDays(hire, year, today) {
  const first = year + '-01-01', last = year + '-12-31', asOf = today < first ? first : today > last ? last : today;
  if (hire > asOf) return 0;
  const hired = Number(hire.slice(0, 4)), monthly = Array.from({ length: 11 }, (_, i) => monthsAfter(hire, i + 1))
    .filter(day => day >= first && day <= asOf).length;
  if (year === hired) return monthly;
  const full = year - hired - (hire.endsWith('-01-01') ? 0 : 1);
  if (full > 0) return Math.min(25, 15 + Math.floor((full - 1) / 2));
  const whole = (utc(hired + 1 + '-01-01') - utc(hired + '-01-01')) / 86400000, worked = (utc(hired + 1 + '-01-01') - utc(hire)) / 86400000;
  return Math.ceil(15 * worked / whole * 2) / 2 + monthly;
}

const clock = x => Number(x.slice(0, 2)) * 60 + Number(x.slice(3));
export const dayMinutes = ({ start, end, breakMinutes }) => Math.min(480, clock(end) - clock(start) - breakMinutes);

export async function leavePlanData({ all, one, org, m }) {
  if (m.role !== 'admin') return {};
  const { settings } = await loadOrgSettings({ one, org }), today = koreaDay(), perDay = dayMinutes(settings.workHours);
  const hires = await all(`SELECT h.user_id,h.hire_date FROM member_hires h JOIN members m ON m.org_id=h.org_id AND m.user_id=h.user_id
    WHERE h.org_id=? AND m.role<>'retired'`, org);
  const now = Number(today.slice(0, 4));
  return { leavePlan: { perDay, hires, rows: hires.flatMap(h => [now, now + 1].map(year => {
    const days = leaveDays(h.hire_date, year, today);
    return { user_id: h.user_id, year, days, minutes: Math.ceil(days * perDay) };
  })) } };
}

export async function leavePlanAction(b, { q, one, db, org, m, user, now, uuid, fail, required, result, settings }) {
  if (!['hr_hire_save', 'hr_leave_grant'].includes(b.action)) return null;
  if (m.role !== 'admin') fail(403, '기관 관리자만 입사일과 연차를 정할 수 있습니다.');
  if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 100) fail(400, '바꿀 직원을 1~100명 골라 주세요.');
  const ids = b.rows.map(x => required(x?.userId, 160, '직원'));
  if (new Set(ids).size !== ids.length) fail(400, '같은 직원이 두 번 들어 있습니다.');
  const active = "EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role<>'retired')";
  const audit = (action, detail) => q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
    SELECT ?,?,?,NULL,?,?,? WHERE changes()=1`, uuid(), org, user.id, action, JSON.stringify(detail), now());
  const today = koreaDay();

  if (b.action === 'hr_hire_save') {
    const statements = b.rows.flatMap(({ userId, hireDate }) => {
      if (hireDate !== '' && (!validDay(hireDate) || hireDate < '1950-01-01' || hireDate > iso(utc(today) + 366 * 86400000))) fail(400, '입사일을 확인해 주세요.');
      return [hireDate === '' ? q('DELETE FROM member_hires WHERE org_id=? AND user_id=?', org, userId)
        : q(`INSERT INTO member_hires(org_id,user_id,hire_date) SELECT ?,?,? WHERE ${active}
          ON CONFLICT(org_id,user_id) DO UPDATE SET hire_date=excluded.hire_date WHERE hire_date<>excluded.hire_date`, org, userId, hireDate, org, userId),
      audit('입사일 저장', { target: userId, hireDate })];
    });
    const saved = await db.batch(statements);
    return result({ ok: true, saved: saved.filter((x, i) => i % 2 === 0 && x.meta.changes).length });
  }

  const thisYear = Number(today.slice(0, 4));
  if (![thisYear, thisYear + 1].includes(b.year)) fail(400, '올해나 내년 연차만 계산해 부여할 수 있습니다.');
  const perDay = dayMinutes(settings.workHours), skipped = [], statements = [], order = [];
  for (const { userId, version } of b.rows) {
    if (!Number.isInteger(version) || version < 0) fail(400, '최신 부여량을 확인해 주세요.');
    const hire = (await one('SELECT hire_date FROM member_hires WHERE org_id=? AND user_id=?', org, userId))?.hire_date;
    if (!hire) { skipped.push(userId); continue; }
    const days = leaveDays(hire, b.year, today), minutes = Math.ceil(days * perDay);
    order.push(userId);
    // 이미 쓴 연차보다 적게 줄이지 않고, 화면을 연 뒤 부여량이 바뀌었으면 덮어쓰지 않는다.
    statements.push(q(`INSERT INTO leave_allocations(org_id,user_id,year,minutes,version)
      SELECT ?,?,?,?,1 WHERE ${active} AND ?>=${usedLeave}
        AND EXISTS(SELECT 1 FROM member_hires WHERE org_id=? AND user_id=? AND hire_date=?)
        AND ?=coalesce((SELECT version FROM leave_allocations WHERE org_id=? AND user_id=? AND year=?),0)
      ON CONFLICT(org_id,user_id,year) DO UPDATE SET minutes=excluded.minutes,version=version+1`,
    org, userId, b.year, minutes, org, userId, minutes, org, userId, b.year, org, userId, hire, version, org, userId, b.year),
    audit('연차 부여량 설정', { target: userId, year: b.year, minutes, version, reason: `입사일 ${hire} 기준 ${days}일` }));
  }
  if (statements.length) (await db.batch(statements)).forEach((x, i) => { if (i % 2 === 0 && !x.meta.changes) skipped.push(order[i / 2]); });
  return result({ ok: true, granted: b.rows.length - skipped.length, skipped });
}
