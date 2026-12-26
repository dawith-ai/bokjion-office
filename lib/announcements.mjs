// 공지와 읽음 확인. 관리자와 결재 관리자가 올리고, 열어 본 때를 읽은 때로 남긴다.
import { registerBackupTable } from './backup.mjs';

registerBackupTable('announcements', { columns: { id: 'text', org_id: 'text', title: 'text', body: 'text', pinned: 'integer', created_by: 'text', version: 'integer',
  created_at: 'text', updated_at: 'text', announced_at: 'text' }, key: ['id'] });
registerBackupTable('announcement_reads', { columns: { org_id: 'text', announcement_id: 'text', user_id: 'text', read_at: 'text' }, key: ['announcement_id', 'user_id'] });

const posters = ['admin', 'manager'];
const poster = "EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role IN ('admin','manager'))";
const gone = '공지를 찾을 수 없습니다. 이미 지워졌을 수 있습니다.';

export async function announcementAction(b, { q, one, all, db, org, m, user, now, uuid, fail, required, result }) {
  if (!['announce_open', 'announce_save', 'announce_delete'].includes(b.action)) return null;
  const time = now(), id = b.id === undefined || b.id === '' ? '' : required(b.id, 80, '공지');
  const stored = id ? await one('SELECT * FROM announcements WHERE org_id=? AND id=?', org, id) : null;
  if (id && !stored) fail(404, gone);
  const mine = stored && (m.role === 'admin' || stored.created_by === user.id && posters.includes(m.role));

  if (b.action === 'announce_open') {
    if (!stored) fail(404, gone);
    // 올린 사람은 읽음에 세지 않는다.
    if (stored.created_by !== user.id) await q(`INSERT OR IGNORE INTO announcement_reads(org_id,announcement_id,user_id,read_at)
      SELECT org_id,id,?,? FROM announcements WHERE org_id=? AND id=?`, user.id, time, org, id).run();
    const { org_id, ...notice } = stored;
    return result({ notice, may: !!mine, ...(mine ? { reads: await all(`SELECT p.user_id,r.read_at FROM members p LEFT JOIN announcement_reads r ON r.org_id=p.org_id AND r.user_id=p.user_id AND r.announcement_id=?
      WHERE p.org_id=? AND p.role<>'retired' AND p.user_id<>? ORDER BY r.read_at IS NULL DESC,p.name`, id, org, stored.created_by) } : {}) });
  }

  if (!posters.includes(m.role)) fail(403, '공지는 기관 관리자와 결재 관리자가 올립니다.');
  if (stored && !mine) fail(403, '공지를 올린 직원과 기관 관리자만 고칠 수 있습니다.');
  if (stored && b.version !== stored.version) fail(409, '다른 직원이 먼저 바꿨습니다. 새로고침해 주세요.');
  const log = (action, title) => q('INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,NULL,?,?,? WHERE changes()=1', uuid(), org, user.id, action, title, time);
  let write;
  if (b.action === 'announce_delete') {
    if (!stored) fail(404, gone);
    write = [q(`DELETE FROM announcements WHERE org_id=? AND id=? AND version=? AND ${poster}`, org, id, b.version, org, user.id), log('공지 삭제', stored.title),
      q('DELETE FROM announcement_reads WHERE org_id=? AND announcement_id=? AND NOT EXISTS(SELECT 1 FROM announcements WHERE org_id=? AND id=?)', org, id, org, id)];
  } else {
    const title = required(b.title, 100, '제목'), body = required(b.body, 5000, '내용'), pinned = b.pinned ? 1 : 0, again = !!b.again;
    write = stored ? [
      q(`UPDATE announcements SET title=?,body=?,pinned=?,version=version+1,updated_at=?,announced_at=CASE WHEN ? THEN ? ELSE announced_at END WHERE org_id=? AND id=? AND version=? AND ${poster}`,
        title, body, pinned, time, again ? 1 : 0, time, org, id, b.version, org, user.id), log(again ? '공지 수정 · 다시 확인' : '공지 수정', title),
      ...(again ? [q('DELETE FROM announcement_reads WHERE org_id=? AND announcement_id=? AND EXISTS(SELECT 1 FROM announcements WHERE org_id=? AND id=? AND announced_at=?)', org, id, org, id, time)] : [])]
      : [q(`INSERT INTO announcements(id,org_id,title,body,pinned,created_by,version,created_at,updated_at,announced_at) SELECT ?,?,?,?,?,?,1,?,?,? WHERE ${poster}`, uuid(), org, title, body, pinned, user.id, time, time, time, org, user.id), log('공지 등록', title)];
  }
  const [saved] = await db.batch(write);
  if (!saved.meta.changes) fail(409, '다른 직원이 먼저 바꿨습니다. 새로고침해 주세요.');
  return result({ ok: true });
}

// 목록에는 본문을 넣지 않는다. 위에 둔 공지가 먼저 온다.
export async function announcementData({ all, org, user }) {
  return { announcements: await all(`SELECT a.id,a.title,a.pinned,a.created_by,a.announced_at,(a.created_by=? OR EXISTS(SELECT 1 FROM announcement_reads r WHERE r.org_id=a.org_id AND r.announcement_id=a.id AND r.user_id=?)) AS seen
    FROM announcements a WHERE a.org_id=? ORDER BY a.pinned DESC,a.announced_at DESC,a.id LIMIT 200`, user.id, user.id, org) };
}
