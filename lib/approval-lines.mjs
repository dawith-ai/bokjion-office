// 내 결재선과 협조. 협조자는 결재선 안의 한 자리이고, 차례와 반려는 결재자와 같다. 결재란에 '협조'로 나온다.
import { registerBackupTable } from './backup.mjs';

registerBackupTable('approval_lines', { columns: { id: 'text', org_id: 'text', user_id: 'text', name: 'text', approvers: 'text', cooperators: 'text', created_at: 'text' }, key: ['id'] });
registerBackupTable('document_cooperators', { columns: { org_id: 'text', doc_id: 'text', user_id: 'text' }, key: ['doc_id', 'user_id'] });

const submits = new Set(['create_doc', 'expense_submit', 'expense_resolve', 'income_resolve', 'hr_submit', 'hr_correction', 'leave_cancel', 'certificate_submit', 'metric_review_submit']);
const drafts = new Set(['create_draft', 'update_draft']);
// 문서 d의 협조자. 문서 번호는 임시저장 때부터 같다.
export const cooperatorsOf = d => `(SELECT json_group_array(user_id) FROM document_cooperators c WHERE c.org_id=${d}.org_id AND c.doc_id=${d}.id) AS cooperators`;

// 결재를 올리거나 임시저장할 때 함께 적는 문장들. 마지막 자리는 반드시 결재자다.
export function cooperatorMarks(b, { q, org, user, fail }) {
  if (b.cooperators === undefined || b.action === 'line_save') return () => [];
  const draft = drafts.has(b.action), list = b.cooperators, chain = Array.isArray(b.approvers) ? b.approvers : [];
  if (!draft && !submits.has(b.action) || !Array.isArray(list) || new Set(list).size !== list.length || list.some(x => typeof x !== 'string' || !chain.includes(x))) fail(400, '협조할 사람은 결재선 안에서 골라 주세요.');
  if (list.length && list.includes(chain.at(-1))) fail(400, '마지막 사람은 협조가 아니라 결재를 해야 합니다.');
  const own = `EXISTS(SELECT 1 FROM ${draft ? 'document_drafts' : 'documents'} WHERE org_id=? AND id=? AND author_id=?)`;
  return id => [...(draft ? [q(`DELETE FROM document_cooperators WHERE org_id=? AND doc_id=? AND ${own}`, org, id, org, id, user.id)] : []),
    ...(list.length ? [q(`INSERT INTO document_cooperators SELECT ?,?,value FROM json_each(?) WHERE ${own}`, org, id, JSON.stringify(list), org, id, user.id)] : [])];
}

const parse = x => ({ ...x, approvers: JSON.parse(x.approvers), cooperators: JSON.parse(x.cooperators) });
export async function lineData({ all, org, user }) {
  return { approvalLines: (await all('SELECT id,name,approvers,cooperators FROM approval_lines WHERE org_id=? AND user_id=? ORDER BY name', org, user.id)).map(parse) };
}
export async function lineAction(b, { q, one, org, user, now, uuid, fail, required, result, validateApprovers }) {
  if (b.action === 'line_delete') {
    const gone = await q('DELETE FROM approval_lines WHERE org_id=? AND user_id=? AND id=?', org, user.id, required(b.id, 80, '결재선')).run();
    if (!gone.meta.changes) fail(404, '저장한 결재선을 찾을 수 없습니다.');
    return result({ ok: true });
  }
  if (b.action !== 'line_save') return null;
  const name = required(b.name, 30, '결재선 이름'), chain = await validateApprovers(b.approvers), coop = b.cooperators ?? [];
  if (!Array.isArray(coop) || new Set(coop).size !== coop.length || coop.some(x => !chain.slice(0, -1).includes(x))) fail(400, '협조할 사람은 마지막 사람을 뺀 결재선 안에서 골라 주세요.');
  // 같은 이름으로 저장하면 바꾼다.
  const saved = await q(`INSERT INTO approval_lines SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM approval_lines WHERE org_id=? AND user_id=? AND name=?) OR (SELECT count(*) FROM approval_lines WHERE org_id=? AND user_id=?)<10
    ON CONFLICT(org_id,user_id,name) DO UPDATE SET approvers=excluded.approvers,cooperators=excluded.cooperators`,
  uuid(), org, user.id, name, JSON.stringify(chain), JSON.stringify(coop), now(), org, user.id, name, org, user.id).run();
  if (!saved.meta.changes) fail(400, '결재선은 10개까지 저장할 수 있습니다.');
  return result(parse(await one('SELECT id,name,approvers,cooperators FROM approval_lines WHERE org_id=? AND user_id=? AND name=?', org, user.id, name)));
}
