// 연차 사용 촉진(근로기준법 제61조): 언제 무엇을 알렸고, 직원이 언제 읽고 뭐라고 답했는지 남긴다.
// 1차는 남은 일수를 알리고 쓸 날을 정해 달라고 하는 것, 2차는 답이 없을 때 기관이 날을 정해 알리는 것이다.
// 기간은 2020년 3월 시행 조문으로 계산한다. 기간을 넘겨도 막지 않고 알려만 준다.
import { registerBackupTable } from './backup.mjs';
import { monthsAfter } from './leave-plan.mjs';
import { addDays, leaveYearOf, validDay } from './work-rules.mjs';
import { loadOrgSettings } from './org-settings.mjs';

registerBackupTable('leave_notices', { columns: { id: 'text', org_id: 'text', user_id: 'text', year: 'integer', round: 'integer', unused_minutes: 'integer',
  period_end: 'text', dates: 'text', sent_by: 'text', sent_at: 'text', read_at: 'text?', reply: 'text?', replied_at: 'text?' }, key: ['id'] });

const koreaDay = time => new Date(Date.parse(time) + 32400000).toISOString().slice(0, 10);

// 끝나는 날에서 거꾸로 센 기간. 12월 31일에 끝나면 1차는 7월 1~10일, 2차는 10월 31일까지다.
export function noticeWindows(end, first) {
  const next = addDays(end, 1), base = monthsAfter(next, first ? -3 : -6);
  return { first, round1: [base, addDays(base, 9)], round2: addDays(monthsAfter(next, first ? -1 : -2), -1),
    // 1년 미만 직원에게 1차 뒤에 새로 생긴 연차
    ...(first ? { late1: [monthsAfter(next, -1), addDays(monthsAfter(next, -1), 4)], late2: addDays(end, -10) } : {}) };
}
// 이 직원의 지금 연차 기간. 입사한 지 1년이 안 됐으면 입사하고 1년이 되는 날까지다.
// 1월 1일 기준이면 입사 이듬해에 두 가지가 겹친다. 달마다 생긴 연차는 입사 1년 전날에, 비례 연차는 12월 31일에 끝난다.
// 6월까지 끝나면 먼저 그것을 다루고, 7월 1차 기간과 겹치면 12월 31일 쪽을 다룬다. firstEnd가 있으면 화면에서 한계를 알린다.
export function noticePeriod(hire, basis, today) {
  const year = leaveYearOf(today, hire, basis), firstEnd = hire && today < monthsAfter(hire, 12) ? addDays(monthsAfter(hire, 12), -1) : '';
  if (firstEnd && (basis === 'hire' || hire.slice(0, 4) === today.slice(0, 4))) return { year, first: true, end: firstEnd };
  if (firstEnd && firstEnd < year + '-07-01') return { year: year - 1, first: true, end: firstEnd, firstEnd };
  if (firstEnd) return { year, first: false, end: year + '-12-31', firstEnd };
  return { year, first: false, end: basis === 'hire' && hire ? addDays(monthsAfter(hire, (year + 1 - Number(hire.slice(0, 4))) * 12), -1) : year + '-12-31' };
}

const parse = row => ({ ...row, dates: JSON.parse(row.dates), reply: row.reply === null ? null : JSON.parse(row.reply) });
export async function leaveNoticeData({ all, one, org, m, user, now }) {
  const rows = (await all(`SELECT id,user_id,year,round,unused_minutes,period_end,dates,sent_by,sent_at,read_at,reply,replied_at FROM leave_notices
    WHERE org_id=? AND (user_id=? OR ?='admin') ORDER BY sent_at DESC,id LIMIT 500`, org, user.id, m.role)).map(parse);
  if (m.role !== 'admin') return { leaveNotices: { rows } };
  const { settings } = await loadOrgSettings({ one, org }), today = koreaDay(now());
  const staff = await all("SELECT p.user_id,h.hire_date FROM members p LEFT JOIN member_hires h ON h.org_id=p.org_id AND h.user_id=p.user_id WHERE p.org_id=? AND p.role<>'retired'", org);
  return { leaveNotices: { rows, periods: staff.map(x => { const p = noticePeriod(x.hire_date, settings.leaveRule.basis, today); return { user_id: x.user_id, ...p, ...noticeWindows(p.end, p.first) }; }) } };
}

export async function leaveNoticeAction(b, { q, one, db, org, m, user, now, uuid, fail, required, result, settings }) {
  if (!['leave_notice_send', 'leave_notice_read', 'leave_notice_reply'].includes(b.action)) return null;
  const time = now(), today = koreaDay(time);
  const days = (list, end, needed) => {
    if (!Array.isArray(list) || list.length > 40 || needed && !list.length || !list.every(x => validDay(x) && x >= today && x <= end) || new Set(list).size !== list.length)
      fail(400, '쉴 날은 오늘부터 ' + end + ' 사이의 날짜로, 겹치지 않게 넣어 주세요.');
    return [...list].sort();
  };
  const audit = (action, detail) => q('INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,NULL,?,?,? WHERE changes()=1',
    uuid(), org, user.id, action, JSON.stringify(detail), time);

  if (b.action === 'leave_notice_send') {
    if (m.role !== 'admin') fail(403, '기관 관리자만 연차 사용 안내를 보낼 수 있습니다.');
    if (![1, 2].includes(b.round) || !Array.isArray(b.rows) || !b.rows.length || b.rows.length > 100) fail(400, '안내를 받을 직원을 골라 주세요.');
    if (new Set(b.rows.map(x => x?.userId)).size !== b.rows.length) fail(400, '같은 직원이 두 번 들어 있습니다.');
    const statements = [];
    for (const x of b.rows) {
      const userId = required(x?.userId, 160, '직원');
      const person = await one("SELECT p.name,h.hire_date FROM members p LEFT JOIN member_hires h ON h.org_id=p.org_id AND h.user_id=p.user_id WHERE p.org_id=? AND p.user_id=? AND p.role<>'retired'", org, userId);
      if (!person) fail(404, '재직 중인 직원을 찾을 수 없습니다.');
      if (!Number.isInteger(x.minutes) || x.minutes < 1 || x.minutes > 60 * 1440) fail(400, '남은 연차 시간을 확인해 주세요.');
      const { year, end } = noticePeriod(person.hire_date, settings.leaveRule.basis, today), dates = days(b.round === 2 ? x.dates : [], end, b.round === 2);
      if (b.round === 2 && !await one('SELECT 1 x FROM leave_notices WHERE org_id=? AND user_id=? AND period_end=? AND round=1', org, userId, end))
        fail(409, person.name + '님에게 1차 안내를 보낸 기록이 없습니다. 1차 안내를 먼저 보내 주세요.');
      statements.push(q(`INSERT INTO leave_notices(id,org_id,user_id,year,round,unused_minutes,period_end,dates,sent_by,sent_at)
        SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role='admin')
          AND NOT EXISTS(SELECT 1 FROM leave_notices WHERE org_id=? AND user_id=? AND period_end=? AND round=? AND date(sent_at,'+9 hours')=?)`,
      uuid(), org, userId, year, b.round, x.minutes, end, JSON.stringify(dates), user.id, time, org, user.id, org, userId, end, b.round, today),
      audit('연차 사용 안내 ' + b.round + '차', { target: userId, year, minutes: x.minutes, dates }));
    }
    const sent = (await db.batch(statements)).filter((x, i) => i % 2 === 0 && x.meta.changes).length;
    if (!sent) fail(409, '오늘 이미 보낸 안내입니다. 새로고침해서 보낸 기록을 확인해 주세요.');
    return result({ ok: true, sent });
  }

  const row = await one('SELECT * FROM leave_notices WHERE org_id=? AND id=? AND user_id=?', org, required(b.id, 80, '안내'), user.id);
  if (!row) fail(404, '받은 안내를 찾을 수 없습니다.');
  if (b.action === 'leave_notice_read') {
    await db.batch([q('UPDATE leave_notices SET read_at=? WHERE org_id=? AND id=? AND user_id=? AND read_at IS NULL', time, org, row.id, user.id), audit('연차 사용 안내 확인', { notice: row.id })]);
    return result({ ok: true });
  }
  if (row.round !== 1) fail(400, '2차 안내에는 기관이 정한 날이 적혀 있어 답하지 않습니다.');
  if (today > row.period_end) fail(400, '이미 끝난 연차 기간입니다.');
  const reply = JSON.stringify(days(b.dates, row.period_end, true));
  // 고친 답은 마지막 것만 남기고, 앞의 답은 활동 기록에서 볼 수 있다.
  await db.batch([q('UPDATE leave_notices SET reply=?,replied_at=?,read_at=coalesce(read_at,?) WHERE org_id=? AND id=? AND user_id=?', reply, time, time, org, row.id, user.id),
    audit('연차 사용 계획 회신', { notice: row.id, dates: JSON.parse(reply) })]);
  return result({ ok: true });
}
