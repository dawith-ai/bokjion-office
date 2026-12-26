import { approvalChainGuard, decodeTemplate, mayUseTemplate, ownFinalGuard, templateChain, templateDocumentBody } from "./admin-settings.mjs";
import { generalDocumentKinds } from "./document-kinds.mjs";
import { cooperatorsOf } from "./approval-lines.mjs";

const actions = ["create_draft", "update_draft", "delete_draft", "submit_draft"];
const ownedDraft = "org_id=? AND author_id=? AND id=?";
const versionedDraft = ownedDraft + " AND version=?";
const templateMarker = "DWTDR1:";

// Template metadata is written only by this service and is kept with the
// author-owned draft. Submitted documents receive rendered, immutable fields.
function decodeDraftTemplate(body) {
  if (typeof body !== "string" || !body.startsWith(templateMarker)) return null;
  try {
    const envelope = JSON.parse(body.slice(templateMarker.length));
    const t = envelope?.template;
    if (t && typeof t.id === "string" && Number.isSafeInteger(t.version) &&
      typeof t.name === "string" && Array.isArray(t.fields) &&
      Array.isArray(t.allowedRoles) && typeof t.departmentId === "string" &&
      Array.isArray(t.approvers) && generalDocumentKinds.includes(t.kind) &&
      typeof envelope.body === "string" && envelope.fieldValues &&
      typeof envelope.fieldValues === "object" && !Array.isArray(envelope.fieldValues)) return envelope;
  } catch {}
  return null;
}
const serialize = draft => {
  const envelope = decodeDraftTemplate(draft.body);
  return { ...draft, ...(envelope ? {
    body: envelope.body, template: envelope.template, fieldValues: envelope.fieldValues,
  } : {}), status: "draft", step: 0, approvers: JSON.parse(draft.approvers),
    cooperators: typeof draft.cooperators === "string" ? JSON.parse(draft.cooperators) : draft.cooperators ?? [] };
};

export async function documentDraftData({ all, org, user }) {
  const drafts = await all(
    `SELECT d.*,${cooperatorsOf("d")} FROM document_drafts d WHERE org_id=? AND author_id=? ORDER BY updated_at DESC,id DESC`,
    org, user.id,
  );
  return drafts.map(serialize);
}

function draftFields(input, fail) {
  const { title = "", kind = generalDocumentKinds[0], body = "", approvers = [] } = input;
  if (typeof title !== "string" || title.length > 150) fail(400, "제목을 확인해 주세요.");
  if (!generalDocumentKinds.includes(kind)) fail(400, "문서 종류를 선택해 주세요.");
  if (typeof body !== "string" || body.length > 20000 || body.startsWith(templateMarker)) fail(400, "본문을 확인해 주세요.");
  if (!Array.isArray(approvers) || approvers.length > 8 || new Set(approvers).size !== approvers.length
    || approvers.some(id => typeof id !== "string" || !id.trim())) {
    fail(400, "결재자를 확인해 주세요.");
  }
  return { title, kind, body, approvers: JSON.stringify(approvers) };
}

async function currentTemplate(ctx, id, version) {
  const {one,org,user,m,fail} = ctx;
  const t = await one("SELECT id,name,kind,body,approvers,version FROM approval_templates WHERE org_id=? AND id=?", org, id);
  if (!t) fail(404, "결재 양식을 찾을 수 없습니다.");
  if (t.version !== version) fail(409, "결재 양식이 변경되었습니다. 새 양식으로 다시 기안해 주세요.");
  const { fields, allowedRoles, departmentId } = decodeTemplate(t.body);
  const department = await one("SELECT department_id FROM member_departments WHERE org_id=? AND user_id=?", org, user.id);
  if (!mayUseTemplate({allowedRoles,departmentId}, m.role, department?.department_id ?? "")) fail(403, "이 결재 양식의 작성 권한이 없습니다.");
  const approvers = JSON.parse(t.approvers);
  // The draft keeps the template's own chain; the author's chain is worked out again on submission.
  const chain = await templateChain(approvers, ctx);
  return { chain, template:{ id:t.id, name:t.name, version:t.version, kind:t.kind, fields, allowedRoles, departmentId, approvers } };
}

function templateFields(input, template, fail) {
  if (input.cooperators?.length || input.templateId !== undefined && input.templateId !== template.id ||
      input.templateVersion !== undefined && input.templateVersion !== template.version ||
      input.kind !== undefined && input.kind !== template.kind ||
      input.approvers !== undefined && JSON.stringify(input.approvers) !== JSON.stringify(template.approvers)) {
    fail(400, "양식 및 지정 결재선은 변경할 수 없습니다.");
  }
  const normalized = draftFields({...input, kind:template.kind, approvers:template.approvers}, fail);
  const values = input.fieldValues ?? {};
  if (!values || typeof values !== "object" || Array.isArray(values) ||
      Object.keys(values).some(key => !template.fields.some(f => f.id === key))) fail(400, "양식 입력 항목을 확인해 주세요.");
  const fieldValues = Object.fromEntries(template.fields.map(f => {
    const value = Object.hasOwn(values,f.id) ? values[f.id] : "";
    if (typeof value !== "string" || value.length > (f.type === "long" ? 2000 : 300)) fail(400, f.label + " 입력값을 확인해 주세요.");
    return [f.id, value];
  }));
  const envelope = templateMarker + JSON.stringify({template,body:normalized.body,fieldValues});
  if (envelope.length > 55000) fail(400, "양식 내용을 줄여 주세요.");
  return {...normalized, body:envelope};
}

const templateGuard = `EXISTS(SELECT 1 FROM approval_templates t WHERE t.org_id=? AND t.id=? AND t.version=?
  AND t.approvers=? AND t.kind=?) AND EXISTS(SELECT 1 FROM members AS author
    WHERE author.org_id=? AND author.user_id=? AND (?='[]' OR author.role IN(SELECT value FROM json_each(?))))
  AND (?='' OR EXISTS(SELECT 1 FROM member_departments WHERE org_id=? AND user_id=? AND department_id=?))`;

export async function documentDraftAction(input, ctx) {
  const { action } = input;
  if (!actions.includes(action)) return null;
  const { q, one, db, org, user, now, uuid, fail, required, result, validateApprovers, attach } = ctx;

  if (action === "create_draft") {
    let fields;
    if (input.templateId !== undefined) {
      const templateId = required(input.templateId,80,"결재 양식");
      if (!Number.isSafeInteger(input.templateVersion) || input.templateVersion<1) fail(400,"양식 버전을 확인해 주세요.");
      const {template}=await currentTemplate(ctx, templateId, input.templateVersion);
      fields=templateFields(input,template,fail);
    } else {
      if(input.templateVersion !== undefined || input.fieldValues !== undefined) fail(400,"결재 양식을 선택해 주세요.");
      fields=draftFields(input,fail);
    }
    const id = uuid();
    const time = now();
    await db.batch([q(`INSERT INTO document_drafts
      (id,org_id,author_id,title,kind,body,approvers,version,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,1,?,?)`,
    id, org, user.id, fields.title, fields.kind, fields.body, fields.approvers, time, time), ...attach(id)]);
    const draft = serialize({
      id, org_id: org, author_id: user.id, ...fields, cooperators: input.cooperators, version: 1, created_at: time, updated_at: time,
    });
    return result({ id, version: draft.version, draft }, 201);
  }

  const id = required(input.id, 80, "문서 번호");
  const scope = [org, user.id, id];
  const draft = await one(`SELECT d.*,${cooperatorsOf("d")} FROM document_drafts d WHERE ${ownedDraft}`, ...scope);
  if (!draft) fail(404, "임시저장 문서를 찾을 수 없습니다.");
  if (!Number.isSafeInteger(input.version) || input.version < 1) fail(400, "문서 버전을 확인해 주세요.");
  const conflict = () => fail(409, "임시저장 문서가 변경되었습니다. 새로고침해 주세요.");
  if (input.version !== draft.version) conflict();
  const versionedScope = [...scope, draft.version];
  const version = draft.version + 1;

  if (action === "delete_draft") {
    const [deleted] = await db.batch([q(`DELETE FROM document_drafts WHERE ${versionedDraft}`, ...versionedScope),
      q('DELETE FROM document_cooperators WHERE org_id=? AND doc_id=? AND changes()=1', org, id)]);
    if (!deleted.meta.changes) conflict();
    return result({ ok: true, id, version: draft.version });
  }

  const time = now();
  const envelope = decodeDraftTemplate(draft.body);
  if (action === "update_draft") {
    let fields;
    if(envelope) {
      // Keep prior template identity and fields even when its administrator
      // changes the live template. The author can still recover their writing.
      fields=templateFields({title:draft.title,body:envelope.body,fieldValues:envelope.fieldValues,...input},envelope.template,fail);
    }else{
      if(input.templateId!==undefined || input.templateVersion!==undefined || input.fieldValues!==undefined) fail(400,"기존 일반 기안의 종류는 맞춤 양식으로 변경할 수 없습니다.");
      fields=draftFields({ ...draft, approvers: JSON.parse(draft.approvers), ...input }, fail);
    }
    const [updated] = await db.batch([q(`UPDATE document_drafts SET title=?,kind=?,body=?,approvers=?,version=?,updated_at=?
      WHERE ${versionedDraft}`,
    fields.title, fields.kind, fields.body, fields.approvers, version, time, ...versionedScope),
      ...(input.cooperators === undefined ? [] : [q(`DELETE FROM document_cooperators WHERE org_id=? AND doc_id=? AND EXISTS(SELECT 1 FROM document_drafts WHERE ${versionedDraft})`, org, id, ...scope, version),
        q(`INSERT INTO document_cooperators SELECT ?,?,value FROM json_each(?) WHERE EXISTS(SELECT 1 FROM document_drafts WHERE ${versionedDraft})`, org, id, JSON.stringify(input.cooperators), ...scope, version)])]);
    if (!updated.meta.changes) conflict();
    return result({ id, version, draft: serialize({ ...draft, ...fields, cooperators: input.cooperators ?? draft.cooperators, version, updated_at: time }) });
  }

  const title = required(draft.title, 150, "제목");
  let body, chain, guard="", guardArgs=[], detail="";
  if (envelope) {
    const current=await currentTemplate(ctx,envelope.template.id,envelope.template.version), t=current.template;
    chain=current.chain;
    // Canonical live data must equal the original server-written snapshot.
    if(JSON.stringify(t)!==JSON.stringify(envelope.template) || draft.kind!==t.kind ||
       draft.approvers!==JSON.stringify(t.approvers)) fail(409,"결재 양식이 변경되었습니다. 새 양식으로 다시 기안해 주세요.");
    const raw=envelope.body===""&&t.fields.length?"":required(envelope.body,20000,"본문");
    body=templateDocumentBody(t,raw,envelope.fieldValues,fail);
    const roles=JSON.stringify(t.allowedRoles);
    guard=" AND "+templateGuard;
    guardArgs=[org,t.id,t.version,draft.approvers,t.kind,org,user.id,roles,roles,t.departmentId,org,user.id,t.departmentId];
    detail=t.name;
  } else {
    body = required(draft.body, 20000, "본문");
    if (body.startsWith(templateMarker)) fail(400,"임시저장 양식이 잘못되었습니다.");
    if (!generalDocumentKinds.includes(draft.kind)) fail(400, "문서 종류를 선택해 주세요.");
    chain=await validateApprovers(JSON.parse(draft.approvers));
  }
  const serialized=JSON.stringify(chain), own=ownFinalGuard(chain,org,user.id);
  const written = await db.batch([
    q(`INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
      SELECT id,org_id,author_id,?,kind,?,'pending',?,0,?,?,?
      FROM document_drafts WHERE ${versionedDraft} AND ${approvalChainGuard}${own.sql}${guard}`,
    title, body, serialized, version, time, time, ...versionedScope, serialized, org,...own.args,...guardArgs),
    q(`DELETE FROM document_drafts WHERE ${versionedDraft} AND changes()=1`, ...versionedScope),
    q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
      SELECT ?,?,?,?,'문서 상신',?,? WHERE changes()=1`, uuid(), org, user.id, id,detail,time),
    // 결재선에서 빠졌거나 마지막 자리로 옮겨진 사람은 협조자가 아니다.
    q("DELETE FROM document_cooperators WHERE org_id=? AND doc_id=? AND user_id NOT IN (SELECT value FROM json_each(?)) AND EXISTS(SELECT 1 FROM documents WHERE org_id=? AND id=?)", org, id, JSON.stringify(chain.slice(0, -1)), org, id),
  ]);
  if (!written[0].meta.changes) {
    const current = await one(`SELECT version FROM document_drafts WHERE ${ownedDraft}`, ...scope);
    if (current?.version !== draft.version) conflict();
    fail(409, "결재 양식 또는 결재자 권한이 변경되었습니다. 다시 선택해 주세요.");
  }
  return result({ ok: true, id, version });
}
