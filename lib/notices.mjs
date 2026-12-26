// 화면을 열어 둔 동안 새 소식을 묻는 가벼운 조회. 문서 본문은 보내지 않는다.
import { myTurn, registryCounts } from './document-registry.mjs';

export async function noticeData(url, { all, one, org, m, user, now, fail }) {
  const time = now(), since = url.searchParams.get('since') || '';
  if (since && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(since)) fail(400, '알림을 확인할 시각이 올바르지 않습니다.');
  const counts = await registryCounts({ one, org, m, user });
  if (!since) return { now: time, counts, items: [] };
  const items = await all(`SELECT * FROM (
      SELECT 'turn' AS kind,d.id,d.title,d.updated_at AS at FROM documents d WHERE d.org_id=? AND d.updated_at>? AND d.author_id<>? AND ${myTurn}
      UNION ALL SELECT d.status,d.id,d.title,d.updated_at FROM documents d WHERE d.org_id=? AND d.updated_at>? AND d.author_id=? AND d.status IN ('approved','rejected') AND d.approvers<>'[]'
        AND NOT EXISTS(SELECT 1 FROM audit a WHERE a.org_id=d.org_id AND a.document_id=d.id AND a.actor_id=d.author_id AND a.action IN ('결재 승인','전결 승인') AND a.created_at>=d.updated_at)
      UNION ALL SELECT 'shared',d.id,d.title,s.created_at FROM document_shares s JOIN documents d ON d.org_id=s.org_id AND d.id=s.doc_id
        WHERE s.org_id=? AND s.user_id=? AND s.created_at>? AND s.read_at IS NULL
      UNION ALL SELECT 'leave',n.id,n.year||'년 연차 사용 안내',n.sent_at FROM leave_notices n WHERE n.org_id=? AND n.user_id=? AND n.sent_at>? AND n.read_at IS NULL
      UNION ALL SELECT 'announce',a.id,a.title,a.announced_at FROM announcements a WHERE a.org_id=? AND a.announced_at>? AND a.created_by<>?
        AND NOT EXISTS(SELECT 1 FROM announcement_reads r WHERE r.org_id=a.org_id AND r.announcement_id=a.id AND r.user_id=?)
      UNION ALL SELECT 'pay',s.month,substr(s.month,1,4)||'년 '||CAST(substr(s.month,6) AS INTEGER)||'월 급여명세서',p.changed_at FROM pay_slips s JOIN pay_months p ON p.org_id=s.org_id AND p.month=s.month
        WHERE s.org_id=? AND s.user_id=? AND p.status='confirmed' AND p.changed_at>? AND s.read_at IS NULL
    ) ORDER BY at DESC,id LIMIT 20`,
  org, since, user.id, user.id, user.id, org, since, user.id, org, user.id, since, org, user.id, since, org, since, user.id, user.id, org, user.id, since);
  return { now: time, counts, items };
}
