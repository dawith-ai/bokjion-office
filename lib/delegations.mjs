// 대결: 결재자가 자리를 비운 기간에 다른 결재자가 그 자리에서 대신 결재한다.
// 문서의 결재선(approvers)은 바꾸지 않는다. 누가 대신했는지는 활동 기록의 '대결 승인·반려'로 남는다.
const approverRole = "IN ('admin','manager','finance')";
const today = "date('now','+9 hours')";
const isApprover = `EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role ${approverRole})`;

// 이 직원에게 전결권이 있는가. SQL 조건으로 쓰며 org와 user에는 열 이름이나 ?를 넣는다.
export const hasFinalRight = (org, user) => `EXISTS(SELECT 1 FROM org_settings fs,
  json_each(CASE WHEN json_valid(fs.body) THEN fs.body ELSE '{}' END,'$.finalApprovers') fr WHERE fs.org_id=${org} AND fr.value=${user})`;

// 지금 이 사람이 문서 d의 현재 단계를 대신 결재할 수 있는가. 본인이 올린 문서와 대결의 대결은 안 된다.
// 한 사람이 두 단계를 승인하지 않도록, 같은 결재선에 있거나 이 문서를 이미 대신 결재한 사람은 전결권이 있을 때만 대신한다. Binds: user.
export const actingDeputy = `EXISTS(SELECT 1 FROM approval_delegations g
  JOIN members gf ON gf.org_id=g.org_id AND gf.user_id=g.from_user AND gf.role ${approverRole}
  JOIN members gt ON gt.org_id=g.org_id AND gt.user_id=g.to_user AND gt.role ${approverRole}
  WHERE g.org_id=d.org_id AND g.to_user=? AND d.status='pending' AND d.author_id<>g.to_user
    AND g.from_user=json_extract(d.approvers,'$['||d.step||']') AND g.cancelled_at IS NULL
    AND ${today} BETWEEN g.start_date AND g.end_date
    AND (NOT EXISTS(SELECT 1 FROM json_each(d.approvers) ga WHERE ga.value=g.to_user)
      AND NOT EXISTS(SELECT 1 FROM audit gd WHERE gd.org_id=d.org_id AND gd.document_id=d.id AND gd.actor_id=g.to_user AND gd.action='대결 승인')
      OR ${hasFinalRight('g.org_id', 'g.to_user')}))`;
// 대신 결재한 문서는 기간이 끝난 뒤에도 볼 수 있다. Binds: user, user.
export const deputyReadable = `(${actingDeputy} OR EXISTS(SELECT 1 FROM audit ga WHERE ga.org_id=d.org_id
  AND ga.document_id=d.id AND ga.actor_id=? AND ga.action IN ('대결 승인','대결 반려')))`;

// 결재 권한을 잃으면 그 사람의 대결 지정도 끝낸다. 나중에 권한을 되찾아도 옛 지정이 되살아나지 않는다.
export const endDelegations = ({ q, org, user, now, uuid }, userId) => [
  q(`UPDATE approval_delegations SET cancelled_at=? WHERE org_id=? AND ? IN (from_user,to_user)
    AND cancelled_at IS NULL AND NOT ${isApprover}`, now(), org, userId, org, userId),
  q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
    SELECT ?,?,?,NULL,'대결자 지정 취소',name||' · 결재 권한이 없어져 자동으로 끝남',? FROM members WHERE changes()>0 AND org_id=? AND user_id=?`,
  uuid(), org, user.id, now(), org, userId)];

export async function delegationData({ all, org, m, user }) {
  return all(`SELECT id,from_user,to_user,start_date,end_date,reason,created_by FROM approval_delegations
    WHERE org_id=? AND cancelled_at IS NULL AND end_date>=${today} AND (?='admin' OR from_user=? OR to_user=?)
    ORDER BY start_date,id`, org, m.role, user.id, user.id);
}

export async function delegationAction(b, { q, one, db, org, m, user, now, uuid, fail, required, result }) {
  if (!['delegation_set', 'delegation_cancel'].includes(b.action)) return null;
  const audit = (action, detail) => q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
    SELECT ?,?,?,NULL,?,?,? WHERE changes()=1`, uuid(), org, user.id, action, detail, now());
  const nameOf = async id => (await one('SELECT name FROM members WHERE org_id=? AND user_id=?', org, id))?.name ?? '';
  const describe = async g => `${await nameOf(g.from_user)} → ${await nameOf(g.to_user)} · ${g.start_date}~${g.end_date}`;

  if (b.action === 'delegation_cancel') {
    const id = required(b.id, 80, '대결 지정');
    const g = await one('SELECT * FROM approval_delegations WHERE org_id=? AND id=?', org, id);
    if (!g || m.role !== 'admin' && g.from_user !== user.id) fail(404, '대결 지정을 찾을 수 없습니다.');
    const [done] = await db.batch([
      q('UPDATE approval_delegations SET cancelled_at=? WHERE org_id=? AND id=? AND cancelled_at IS NULL', now(), org, id),
      audit('대결자 지정 취소', await describe(g))]);
    if (!done.meta.changes) fail(409, '이미 취소된 지정입니다. 새로고침해 주세요.');
    return result({ ok: true });
  }

  const from = required(b.fromUserId ?? user.id, 160, '자리를 비우는 사람'), to = required(b.toUserId, 160, '대신 결재할 사람');
  if (from !== user.id && m.role !== 'admin') fail(403, '다른 사람의 대결자는 기관 관리자만 지정할 수 있습니다.');
  if (from === to) fail(400, '자리를 비우는 사람과 다른 결재자를 골라 주세요.');
  const day = (value, label) => {
    const x = required(value, 10, label), at = Date.parse(x + 'T00:00:00Z');
    if (!/^\d{4}-\d\d-\d\d$/.test(x) || !Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== x) fail(400, label + '을 확인해 주세요.');
    return x;
  };
  const start = day(b.startDate, '시작일'), end = day(b.endDate, '종료일');
  const current = new Date(Date.now() + 32400000).toISOString().slice(0, 10);
  if (end < start || end < current) fail(400, '종료일은 오늘 이후이면서 시작일보다 빠르지 않아야 합니다.');
  if (Date.parse(end) - Date.parse(start) > 366 * 86400000) fail(400, '대결 기간은 1년까지 정할 수 있습니다.');
  const reason = required(b.reason, 100, '사유');
  for (const id of [from, to]) if (!await one(`SELECT 1 WHERE ${isApprover}`, org, id)) fail(400, '결재 권한이 있는 직원만 지정할 수 있습니다.');

  // 같은 기간에 대결자가 둘이면 누가 책임지는지 흐려지고, 대결자도 자리를 비우면 문서가 멈춘다.
  const g = { from_user: from, to_user: to, start_date: start, end_date: end };
  const [made] = await db.batch([
    q(`INSERT INTO approval_delegations(id,org_id,from_user,to_user,start_date,end_date,reason,created_by,created_at)
      SELECT ?,?,?,?,?,?,?,?,? WHERE ${isApprover} AND ${isApprover} AND NOT EXISTS(SELECT 1 FROM approval_delegations
        WHERE org_id=? AND (from_user IN (?,?) OR to_user=?) AND cancelled_at IS NULL AND start_date<=? AND end_date>=?)`,
    uuid(), org, from, to, start, end, reason, user.id, now(), org, from, org, to, org, from, to, from, end, start),
    audit('대결자 지정', `${await describe(g)} · ${reason}`)]);
  if (!made.meta.changes) fail(409, '그 기간에 이미 대결자를 정했거나, 두 사람 중 한 명이 다른 대결과 겹칩니다. 관리자와 지정 내역을 확인해 주세요.');
  return result({ ok: true }, 201);
}
