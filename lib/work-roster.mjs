// 교대 근무표. 날짜마다 직원의 근무조를 적는다. 행이 없으면 쉬는 날이다. 모든 직원이 보고 관리자가 고친다.
import { addDays, validDay } from './work-rules.mjs';

const span = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000 + 1;

export async function rosterRows(all, org, from, to, userId) {
  return all(`SELECT user_id,work_date,shift_id FROM work_rosters WHERE org_id=? AND work_date BETWEEN ? AND ?${userId ? ' AND user_id=?' : ''}
    ORDER BY work_date,user_id`, org, from, to, ...(userId ? [userId] : []));
}

export async function rosterAction(b, { q, all, db, org, m, user, now, uuid, fail, result, settings }) {
  if (!['roster_read', 'roster_save', 'roster_fill'].includes(b.action)) return null;
  const day = (x, label) => { if (!validDay(x) || x < '2000-01-01' || x > '2100-12-31') fail(400, label + '을 확인해 주세요.'); return x; };
  if (b.action === 'roster_read') {
    const from = day(b.from, '시작일'), to = day(b.to, '종료일');
    if (to < from || span(from, to) > 42) fail(400, '근무표는 한 번에 42일까지 볼 수 있습니다.');
    return result({ from, to, rows: await rosterRows(all, org, from, to) });
  }
  if (m.role !== 'admin') fail(403, '기관 관리자만 근무표를 고칠 수 있습니다.');
  const known = id => id === '' || settings.shifts.some(s => s.id === id);
  const people = new Set((await all("SELECT user_id FROM members WHERE org_id=? AND role<>'retired'", org)).map(x => x.user_id));
  const worker = id => { if (!people.has(id) || !settings.shiftWorkers.includes(id)) fail(400, '교대 근무로 지정한 재직 직원만 넣을 수 있습니다.'); return id; };
  let cells;
  if (b.action === 'roster_save') {
    if (!Array.isArray(b.cells) || !b.cells.length || b.cells.length > 400) fail(400, '바꿀 근무를 골라 주세요.');
    cells = b.cells.map(c => {
      if (!known(c?.shiftId) || !known(c?.before) && typeof c?.before !== 'string') fail(400, '근무조를 확인해 주세요.');
      return { userId: worker(c.userId), date: day(c.date, '근무일'), shiftId: c.shiftId, before: c.before };
    });
    if (new Set(cells.map(c => c.userId + c.date)).size !== cells.length) fail(400, '같은 날짜가 두 번 들어 있습니다.');
  } else {
    // 돌아가는 순서로 채우기: 시작일부터 끝나는 날까지 순서를 되풀이한다. 있던 근무는 바꾼다.
    const userId = worker(b.userId), from = day(b.from, '시작일'), to = day(b.to, '종료일'), order = b.order;
    if (to < from || span(from, to) > 92) fail(400, '한 번에 92일까지 채울 수 있습니다.');
    if (!Array.isArray(order) || !order.length || order.length > 14 || !order.every(known) || order.every(x => x === '')) fail(400, '돌아가는 순서를 확인해 주세요.');
    cells = Array.from({ length: span(from, to) }, (_, i) => ({ userId, date: addDays(from, i), shiftId: order[i % order.length] }));
  }
  // 화면을 연 뒤 다른 사람이 바꾼 칸은 덮어쓰지 않는다.
  const saved = await db.batch([...cells.map(({ userId, date, shiftId, before }) => {
    const same = before === undefined ? '1=1' : "coalesce((SELECT shift_id FROM work_rosters WHERE org_id=? AND user_id=? AND work_date=?),'')=?";
    const args = before === undefined ? [] : [org, userId, date, before];
    return shiftId === '' ? q(`DELETE FROM work_rosters WHERE org_id=? AND user_id=? AND work_date=? AND ${same}`, org, userId, date, ...args)
      : q(`INSERT INTO work_rosters(org_id,user_id,work_date,shift_id) SELECT ?,?,?,? WHERE ${same}
        ON CONFLICT(org_id,user_id,work_date) DO UPDATE SET shift_id=excluded.shift_id`, org, userId, date, shiftId, ...args);
  }), q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) VALUES(?,?,?,NULL,'근무표 저장',?,?)`, uuid(), org, user.id,
    JSON.stringify(b.action === 'roster_fill' ? { target: b.userId, from: b.from, to: b.to, order: b.order } : cells.length <= 20 ? cells.map(c => [c.userId, c.date, c.shiftId])
      : { count: cells.length, from: cells.map(c => c.date).sort()[0], to: cells.map(c => c.date).sort().at(-1), users: [...new Set(cells.map(c => c.userId))].slice(0, 30) }), now())]);
  const skipped = b.action === 'roster_save' ? cells.filter((c, i) => c.shiftId !== c.before && !saved[i].meta.changes).length : 0;
  return result({ ok: true, saved: cells.length - skipped, skipped });
}
