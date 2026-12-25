import { documentReadable, readerArgs } from './document-registry.mjs';

// 참조(cc) and 공람(view) only ever widen read access. Nothing here removes a
// share, and approval rights still come solely from documents.approvers.
const MAX_SHARES = 30;
const actions = ['doc_share_add', 'doc_share_read', 'doc_share_list'];
const inTargets = 'IN (SELECT value FROM json_each(?))';
const forbidden = '참조는 결재 진행 중에 작성자가, 공람은 결재 완료 후 작성자·결재자·관리자가 지정할 수 있습니다.';
const badTargets = '기관 직원을 1~30명 선택해 주세요.';

export async function documentShareAction(b, ctx) {
  if (!actions.includes(b.action)) return null;
  const { q, one, all, db, org, m, user, now, uuid, fail, required, result } = ctx;
  const id = required(b.id, 80, '문서 번호');

  if (b.action === 'doc_share_read') {
    if (!await one('SELECT 1 FROM document_shares WHERE org_id=? AND doc_id=? AND user_id=?', org, id, user.id)) fail(404, '문서를 찾을 수 없습니다.');
    const time = now();
    await db.batch([
      q(`UPDATE document_shares SET read_at=? WHERE org_id=? AND doc_id=? AND user_id=? AND read_at IS NULL
        AND EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role<>'retired')`, time, org, id, user.id, org, user.id),
      q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
        SELECT ?,?,?,?,'공람 확인','',? WHERE changes()=1`, uuid(), org, user.id, id, time),
    ]);
    return result({ ok: true });
  }

  // Unreadable and nonexistent documents are deliberately indistinguishable.
  const d = await one(`SELECT d.author_id,d.status,d.approvers FROM documents d WHERE d.org_id=? AND d.id=? AND ${documentReadable}`, org, id, ...readerArgs(user, m));
  if (!d) fail(404, '문서를 찾을 수 없습니다.');
  if (b.action === 'doc_share_list') {
    return result({ shares: await all('SELECT user_id,kind,added_by,created_at,read_at FROM document_shares WHERE org_id=? AND doc_id=? ORDER BY created_at,user_id', org, id) });
  }

  if (!['cc', 'view'].includes(b.kind)) fail(400, '참조 또는 공람을 선택해 주세요.');
  if (!Array.isArray(b.userIds) || !b.userIds.length || b.userIds.length > MAX_SHARES
    || b.userIds.some(x => typeof x !== 'string' || !x || x.length > 200)) fail(400, badTargets);
  const isAuthor = d.author_id === user.id;
  const allowed = b.kind === 'cc' ? d.status === 'pending' && isAuthor
    : d.status === 'approved' && (isAuthor || m.role === 'admin' || JSON.parse(d.approvers).includes(user.id));
  if (!allowed) fail(403, forbidden);

  const ids = [...new Set(b.userIds)], targets = JSON.stringify(ids);
  const valid = await one(`SELECT count(*) n FROM members WHERE org_id=? AND role<>'retired' AND user_id<>? AND user_id ${inTargets}`, org, d.author_id, targets);
  if (valid.n !== ids.length) fail(400, badTargets);
  const others = await one(`SELECT count(*) n FROM document_shares WHERE org_id=? AND doc_id=? AND user_id NOT ${inTargets}`, org, id, targets);
  if (others.n + ids.length > MAX_SHARES) fail(409, '한 문서에는 참조·공람을 합해 30명까지 지정할 수 있습니다.');

  // The checks above only choose the error message. This statement repeats every
  // one of them, so a concurrent approval, retirement or share cannot slip by.
  const time = now();
  const written = await db.batch([
    q(`INSERT OR IGNORE INTO document_shares(org_id,doc_id,user_id,kind,added_by,created_at,read_at)
      SELECT d.org_id,d.id,t.user_id,?,actor.user_id,?,NULL
      FROM documents d
      JOIN members actor ON actor.org_id=d.org_id AND actor.user_id=? AND actor.role<>'retired'
      JOIN members t ON t.org_id=d.org_id AND t.role<>'retired' AND t.user_id<>d.author_id
      WHERE d.org_id=? AND d.id=? AND t.user_id ${inTargets}
        AND ((?='cc' AND d.status='pending' AND d.author_id=actor.user_id)
          OR (?='view' AND d.status='approved' AND (d.author_id=actor.user_id OR actor.role='admin'
            OR EXISTS(SELECT 1 FROM json_each(d.approvers) a WHERE a.value=actor.user_id))))
        AND (SELECT count(*) FROM members x WHERE x.org_id=d.org_id AND x.role<>'retired' AND x.user_id<>d.author_id AND x.user_id ${inTargets})=?
        AND (SELECT count(*) FROM document_shares s WHERE s.org_id=d.org_id AND s.doc_id=d.id AND s.user_id NOT ${inTargets})+?<=?`,
    b.kind, time, user.id, org, id, targets, b.kind, b.kind, targets, ids.length, targets, ids.length, MAX_SHARES),
    // Names come from the newest rows, exactly as many as were just written, so repeated
    // targets are not logged twice even when two requests share a millisecond.
    q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
      SELECT ?,?,?,?,?,substr(coalesce((SELECT group_concat(name,', ') FROM (
        SELECT t.name FROM (SELECT user_id FROM document_shares WHERE org_id=? AND doc_id=? ORDER BY rowid DESC LIMIT changes()) s
        JOIN members t ON t.org_id=? AND t.user_id=s.user_id ORDER BY t.name,t.user_id)),''),1,500),?
      WHERE changes()>0`,
    uuid(), org, user.id, id, b.kind === 'cc' ? '참조 지정' : '공람 지정', org, id, org, time),
  ]);
  const added = written[0].meta.changes;
  if (!added) {
    // Zero rows is either a harmless repeat or a guard that failed meanwhile.
    const present = await one(`SELECT count(*) n FROM document_shares WHERE org_id=? AND doc_id=? AND user_id ${inTargets}`, org, id, targets);
    if (present.n !== ids.length) fail(409, '문서 또는 직원 정보가 변경되었습니다. 새로고침해 주세요.');
  }
  return result({ ok: true, added }, 201);
}

export async function documentShareData({ one, org, user }) {
  const row = await one(`SELECT count(*) unread FROM document_shares s JOIN documents d ON d.id=s.doc_id AND d.org_id=s.org_id
    WHERE s.org_id=? AND s.user_id=? AND s.read_at IS NULL`, org, user.id);
  return { shares: { unread: row.unread } };
}
