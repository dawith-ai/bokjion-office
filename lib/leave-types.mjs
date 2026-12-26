// 연차가 아닌 휴가(병가, 경조휴가 등)와 승인된 휴가의 취소.
import { approvalChainGuard, ownFinalGuard } from './admin-settings.mjs';
import { registerBackupTable } from './backup.mjs';

registerBackupTable('leave_details', { columns: { org_id: 'text', doc_id: 'text', type_id: 'text', name: 'text', pay: 'text' }, key: ['doc_id'] });
registerBackupTable('leave_cancellations', { columns: { org_id: 'text', doc_id: 'text', request_id: 'text' }, key: ['doc_id', 'request_id'] });

const cancelOf = (h, column, statuses) => `SELECT ${column} FROM leave_cancellations lc JOIN documents lcd ON lcd.org_id=lc.org_id AND lcd.id=lc.doc_id
  WHERE lc.org_id=${h}.org_id AND lc.request_id=${h}.id AND lcd.status IN (${statuses})`;
// hr_requests 줄이 아직 유효한가. 취소 신청이 승인되기 전까지는 휴가가 그대로다.
export const notCancelled = h => `NOT EXISTS(${cancelOf(h, '1', "'approved'")})`;
export const cancelPending = h => `EXISTS(${cancelOf(h, '1', "'pending'")})`;
export const liveCancel = (h, column) => `(${cancelOf(h, column, "'pending','approved'")} LIMIT 1)`;
export const isAnnual = h => `NOT EXISTS(SELECT 1 FROM leave_details ld WHERE ld.org_id=${h}.org_id AND ld.doc_id=${h}.doc_id)`;

const words = day => Number(day.slice(5, 7)) + '월 ' + Number(day.slice(8)) + '일';

export async function leaveCancelAction(b, { q, one, all, db, org, user, now, uuid, fail, required, result, validateApprovers, attach }) {
  if (b.action !== 'leave_cancel') return null;
  const docId = required(b.docId, 80, '취소할 휴가'), ids = b.requestIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 130 || ids.some(x => typeof x !== 'string' || x.length > 80) || new Set(ids).size !== ids.length)
    fail(400, '취소할 날을 하나 이상 고르세요.');
  const doc = await one(`SELECT d.title,d.status,ld.name,CASE WHEN r.doc_id IS NULL THEN NULL ELSE printf('%04d-%06d',r.year,r.sequence) END number
    FROM documents d LEFT JOIN leave_details ld ON ld.org_id=d.org_id AND ld.doc_id=d.id
    LEFT JOIN document_registrations r ON r.org_id=d.org_id AND r.doc_id=d.id
    WHERE d.org_id=? AND d.id=? AND d.author_id=? AND d.kind='휴가 신청'`, org, docId, user.id);
  if (!doc) fail(404, '내가 신청한 휴가를 찾을 수 없습니다.');
  if (doc.status !== 'approved') fail(409, '결재가 끝난 휴가만 취소를 신청할 수 있습니다. 결재가 시작되지 않았으면 문서를 열어 회수하세요.');
  const open = `FROM hr_requests h JOIN documents d ON d.org_id=h.org_id AND d.id=h.doc_id
    WHERE h.org_id=? AND h.doc_id=? AND h.user_id=? AND h.type='leave' AND d.status='approved'
      AND h.id IN (SELECT value FROM json_each(?)) AND NOT EXISTS(${cancelOf('h', '1', "'pending','approved'")})`;
  const args = [org, docId, user.id, JSON.stringify(ids)], again = '이미 취소했거나 취소 결재를 기다리는 날이 들어 있습니다. 새로고침해 주세요.';
  const days = await all(`SELECT h.work_date,h.start,h.end,h.minutes ${open} ORDER BY h.work_date`, ...args);
  if (days.length !== ids.length) fail(409, again);
  const reason = required(b.reason, 2000, '취소 사유'), chain = await validateApprovers(b.approvers), encoded = JSON.stringify(chain), own = ownFinalGuard(chain, org, user.id);
  const minutes = days.reduce((n, x) => n + x.minutes, 0), first = days[0].work_date, last = days.at(-1).work_date, id = uuid(), time = now();
  const body = ['휴가 취소 신청 (한국 시간)', '원래 신청: ' + doc.title + (doc.number ? ' (' + doc.number + ')' : ''),
    (doc.name ? '취소하는 ' + doc.name : '돌려받는 연차') + ' ' + minutes + '분', `취소하는 날 ${days.length}일: ${days.map(x => words(x.work_date)).join(', ')}`, reason].join('\n');
  const [created] = await db.batch([
    q(`INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
      SELECT ?,?,?,?,'휴가 취소 신청',?,'pending',?,0,1,?,? WHERE (${approvalChainGuard}) AND (SELECT count(*) ${open})=?${own.sql}`,
    id, org, user.id, '휴가 취소 신청 ' + first + (last === first ? '' : ' ~ ' + last), body, encoded, time, time, encoded, org, ...args, ids.length, ...own.args),
    q('INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1', uuid(), org, user.id, id, '휴가 취소 신청', docId, time),
    ...ids.map(x => q('INSERT INTO leave_cancellations(org_id,doc_id,request_id) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM documents WHERE org_id=? AND id=?)', org, id, x, org, id)),
    ...attach(id),
  ]);
  if (!created.meta.changes) fail(409, again);
  return result({ id }, 201);
}
