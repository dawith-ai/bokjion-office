// 공용 일정. 기관 일정은 모든 직원이 올리고, 휴가·근무표·쉬는 날은 원래 자료에서 읽어 함께 보여 준다.
import { registerBackupTable } from './backup.mjs';
import { addDays, validDay } from './work-rules.mjs';
import { notCancelled } from './leave-types.mjs';
import { rosterRows } from './work-roster.mjs';

registerBackupTable('calendar_events', { columns: { id: 'text', org_id: 'text', title: 'text', start_date: 'text', end_date: 'text', start_time: 'text', end_time: 'text',
  place: 'text', created_by: 'text', version: 'integer', created_at: 'text', updated_at: 'text' }, key: ['id'] });

export async function calendarAction(b, { q, one, all, db, org, m, user, now, uuid, fail, required, result, settings }) {
  if (!['calendar_read', 'calendar_save', 'calendar_delete'].includes(b.action)) return null;
  const day = (x, label) => { if (!validDay(x) || x < '2000-01-01' || x > '2100-12-31') fail(400, label + '을 확인해 주세요.'); return x; };
  if (b.action === 'calendar_read') {
    const from = day(b.from, '시작일'), to = day(b.to, '종료일');
    if (to < from || to > addDays(from, 41)) fail(400, '일정은 한 번에 42일까지 볼 수 있습니다.');
    const hr = settings.modules.hr;
    const [events, leaves, roster] = await Promise.all([
      all(`SELECT id,title,start_date,end_date,start_time,end_time,place,created_by,version FROM calendar_events
        WHERE org_id=? AND start_date<=? AND end_date>=? ORDER BY start_date,start_time,title,id LIMIT 1000`, org, to, from),
      // 승인된 휴가의 이름과 시간만. 사유는 보내지 않는다. 남의 휴가는 기관이 켰을 때와 관리자에게만 보인다.
      hr ? all(`SELECT h.user_id,h.start,h.end FROM hr_requests h JOIN documents d ON d.org_id=h.org_id AND d.id=h.doc_id
        WHERE h.org_id=? AND h.type='leave' AND d.status='approved' AND ${notCancelled('h')} AND h.start<? AND h.end>=? AND (?=1 OR ?='admin' OR h.user_id=?) ORDER BY h.start,h.user_id`,
      org, addDays(to, 1), from, settings.calendar.shareLeave ? 1 : 0, m.role, user.id) : [],
      hr ? rosterRows(all, org, from, to) : [],
    ]);
    return result({ from, to, events, leaves, roster, holidays: settings.holidays.filter(x => x.date >= from && x.date <= to) });
  }

  const time = now(), mine = "(created_by=? OR EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role='admin'))";
  const log = (action, title, date) => q('INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,NULL,?,?,? WHERE changes()=1', uuid(), org, user.id, action, title + ' · ' + date, time);
  const stored = b.id ? await one('SELECT title,start_date,created_by,version FROM calendar_events WHERE org_id=? AND id=?', org, required(b.id, 80, '일정')) : null;
  if (b.action === 'calendar_delete' || b.id) {
    if (!stored) fail(404, '일정을 찾을 수 없습니다. 이미 지워졌을 수 있습니다.');
    if (stored.created_by !== user.id && m.role !== 'admin') fail(403, '일정을 올린 직원과 기관 관리자만 고칠 수 있습니다.');
    if (b.version !== stored.version) fail(409, '다른 직원이 먼저 바꿨습니다. 새로고침해 주세요.');
  }
  let write;
  if (b.action === 'calendar_delete') write = [q(`DELETE FROM calendar_events WHERE org_id=? AND id=? AND version=? AND ${mine}`, org, b.id, b.version, user.id, org, user.id), log('일정 삭제', stored.title, stored.start_date)];
  else {
    const title = required(b.title, 80, '일정 이름'), place = b.place ? required(b.place, 80, '장소') : '';
    const start = day(b.startDate, '시작일'), end = day(b.endDate || start, '끝나는 날');
    const clock = x => x === undefined || x === '' ? '' : typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? x : fail(400, '시각을 확인해 주세요.');
    const at = clock(b.startTime), until = clock(b.endTime);
    if (end < start || end > addDays(start, 365)) fail(400, '끝나는 날은 시작일부터 1년 안으로 넣어 주세요.');
    if (until && !at || until && start === end && until <= at) fail(400, '끝나는 시각을 시작 시각보다 늦게 넣어 주세요.');
    write = [stored ? q(`UPDATE calendar_events SET title=?,start_date=?,end_date=?,start_time=?,end_time=?,place=?,version=version+1,updated_at=? WHERE org_id=? AND id=? AND version=? AND ${mine}`,
      title, start, end, at, until, place, time, org, b.id, b.version, user.id, org, user.id)
      : q('INSERT INTO calendar_events(id,org_id,title,start_date,end_date,start_time,end_time,place,created_by,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?)',
        uuid(), org, title, start, end, at, until, place, user.id, time, time), log(stored ? '일정 수정' : '일정 등록', title, start)];
  }
  const [saved] = await db.batch(write);
  if (!saved.meta.changes) fail(409, '다른 직원이 먼저 바꿨습니다. 새로고침해 주세요.');
  return result({ ok: true });
}
