import { approvalChainGuard } from "./admin-settings.mjs";
import { generalDocumentKinds } from "./document-kinds.mjs";

const actions = ["create_draft", "update_draft", "delete_draft", "submit_draft"];
const ownedDraft = "org_id=? AND author_id=? AND id=?";
const versionedDraft = ownedDraft + " AND version=?";
const serialize = draft => ({ ...draft, status: "draft", step: 0, approvers: JSON.parse(draft.approvers) });

export async function documentDraftData({ all, org, user }) {
  const drafts = await all(
    "SELECT * FROM document_drafts WHERE org_id=? AND author_id=? ORDER BY updated_at DESC,id DESC",
    org, user.id,
  );
  return drafts.map(serialize);
}

function draftFields(input, fail) {
  const { title = "", kind = generalDocumentKinds[0], body = "", approvers = [] } = input;
  if (typeof title !== "string" || title.length > 150) fail(400, "제목을 확인해 주세요.");
  if (!generalDocumentKinds.includes(kind)) fail(400, "문서 종류를 선택해 주세요.");
  if (typeof body !== "string" || body.length > 20000) fail(400, "본문을 확인해 주세요.");
  if (!Array.isArray(approvers) || approvers.length > 8 || new Set(approvers).size !== approvers.length
    || approvers.some(id => typeof id !== "string" || !id.trim())) {
    fail(400, "결재자를 확인해 주세요.");
  }
  return { title, kind, body, approvers: JSON.stringify(approvers) };
}

export async function documentDraftAction(input, ctx) {
  const { action } = input;
  if (!actions.includes(action)) return null;
  const { q, one, db, org, user, now, uuid, fail, required, result, validateApprovers } = ctx;

  if (action === "create_draft") {
    const fields = draftFields(input, fail);
    const id = uuid();
    const time = now();
    await q(`INSERT INTO document_drafts
      (id,org_id,author_id,title,kind,body,approvers,version,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,1,?,?)`,
    id, org, user.id, fields.title, fields.kind, fields.body, fields.approvers, time, time).run();
    const draft = serialize({
      id, org_id: org, author_id: user.id, ...fields, version: 1, created_at: time, updated_at: time,
    });
    return result({ id, version: draft.version, draft }, 201);
  }

  const id = required(input.id, 80, "문서 번호");
  const scope = [org, user.id, id];
  const draft = await one(`SELECT * FROM document_drafts WHERE ${ownedDraft}`, ...scope);
  if (!draft) fail(404, "임시저장 문서를 찾을 수 없습니다.");
  if (!Number.isSafeInteger(input.version) || input.version < 1) fail(400, "문서 버전을 확인해 주세요.");
  const conflict = () => fail(409, "임시저장 문서가 변경되었습니다. 새로고침해 주세요.");
  if (input.version !== draft.version) conflict();
  const versionedScope = [...scope, draft.version];
  const version = draft.version + 1;

  if (action === "delete_draft") {
    const deleted = await q(`DELETE FROM document_drafts WHERE ${versionedDraft}`, ...versionedScope).run();
    if (!deleted.meta.changes) conflict();
    return result({ ok: true, id, version: draft.version });
  }

  const time = now();
  if (action === "update_draft") {
    const fields = draftFields({ ...draft, approvers: JSON.parse(draft.approvers), ...input }, fail);
    const updated = await q(`UPDATE document_drafts SET title=?,kind=?,body=?,approvers=?,version=?,updated_at=?
      WHERE ${versionedDraft}`,
    fields.title, fields.kind, fields.body, fields.approvers, version, time, ...versionedScope).run();
    if (!updated.meta.changes) conflict();
    return result({ id, version, draft: serialize({ ...draft, ...fields, version, updated_at: time }) });
  }

  const title = required(draft.title, 150, "제목");
  const body = required(draft.body, 20000, "본문");
  if (!generalDocumentKinds.includes(draft.kind)) fail(400, "문서 종류를 선택해 주세요.");
  await validateApprovers(JSON.parse(draft.approvers));
  const written = await db.batch([
    q(`INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
      SELECT id,org_id,author_id,?,kind,?,'pending',approvers,0,?,created_at,?
      FROM document_drafts WHERE ${versionedDraft} AND ${approvalChainGuard}`,
    title, body, version, time, ...versionedScope, draft.approvers, org),
    q(`DELETE FROM document_drafts WHERE ${versionedDraft} AND changes()=1`, ...versionedScope),
    q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
      SELECT ?,?,?,?,'문서 상신','',? WHERE changes()=1`, uuid(), org, user.id, id, time),
  ]);
  if (!written[0].meta.changes) {
    const current = await one(`SELECT version FROM document_drafts WHERE ${ownedDraft}`, ...scope);
    if (current?.version !== draft.version) conflict();
    fail(409, "결재자 권한이 변경되었습니다. 다시 선택해 주세요.");
  }
  return result({ ok: true, id, version });
}
