import { generalDocumentKinds } from "./document-kinds.mjs";
import { endDelegations } from "./delegations.mjs";
import { clearLostHead, mayApproveOwn } from "./org-settings.mjs";

const editableRoles = ["manager", "finance", "staff"];
const roleLabels = { admin: "기관 관리자", manager: "결재 관리자", finance: "회계 담당", staff: "일반 직원" };

// The envelope is stored in the template body only. Existing text/DWDOC1
// templates and existing submitted documents remain unchanged.
const templateMarker = "DWTPL1:";
const fieldTypes = ["text", "long", "date", "number", "select"];
const allRoles = Object.keys(roleLabels);
const safeText = value => String(value ?? "").replace(/[&<>"']/g, ch =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
export function decodeTemplate(body) {
  if (typeof body === "string" && body.startsWith(templateMarker)) {
    try {
      const t = JSON.parse(body.slice(templateMarker.length));
      if (t && typeof t.body === "string" && Array.isArray(t.fields) && t.fields.length <= 12 &&
          t.fields.every((f,i) => f && f.id === "f" + (i + 1) && typeof f.label === "string" &&
            fieldTypes.includes(f.type) && typeof f.required === "boolean" && Array.isArray(f.options) &&
            f.options.every(option => typeof option === "string")) &&
          Array.isArray(t.allowedRoles) && t.allowedRoles.every(role => allRoles.includes(role)) &&
          typeof t.departmentId === "string") return t;
    } catch { /* old literal text resembling the marker */ }
  }
  return { body, fields: [], allowedRoles: [], departmentId: "" };
}
export function mayUseTemplate(template, role, departmentId) {
  return (!template.allowedRoles.length || template.allowedRoles.includes(role)) &&
    (!template.departmentId || template.departmentId === departmentId);
}
const templateScopeSQL = `json_extract(
  CASE WHEN substr(body,1,7)='DWTPL1:' AND json_valid(substr(body,8))
       THEN substr(body,8) ELSE '{}' END,'$.departmentId')`;

function normalizeFields(input, fail, required) {
  if (!Array.isArray(input) || input.length > 12) fail(400, "입력 항목은 최대 12개입니다.");
  const labels = new Set();
  return input.map((field, i) => {
    if (!field || typeof field !== "object" || !fieldTypes.includes(field.type) ||
        typeof field.required !== "boolean") fail(400, "입력 항목의 종류와 필수 여부를 확인해 주세요.");
    const label = required(field.label, 60, "항목 이름");
    const normalized = label.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
    if (labels.has(normalized)) fail(400, "같은 이름의 입력 항목이 있습니다.");
    labels.add(normalized);
    let options = [];
    if (field.type === "select") {
      if (!Array.isArray(field.options) || field.options.length < 2 || field.options.length > 12) {
        fail(400, label + " 선택지는 2~12개로 지정해 주세요.");
      }
      options = field.options.map(x => required(x, 80, label + " 선택지"));
      if (new Set(options).size !== options.length) fail(400, label + " 선택지가 중복됩니다.");
    }
    return { id: "f" + (i + 1), label, type: field.type, required: field.required, options };
  });
}
export function templateDocumentBody(template, body, values, fail) {
  if (!template.fields.length) return body;
  if (!values || typeof values !== "object" || Array.isArray(values) ||
      Object.keys(values).some(key => !template.fields.some(f => f.id === key))) {
    fail(400, "양식의 입력 항목을 다시 확인해 주세요.");
  }
  const rows = template.fields.map(field => {
    let value = Object.hasOwn(values, field.id) ? values[field.id] : "";
    if (typeof value !== "string") fail(400, field.label + " 입력값을 확인해 주세요.");
    value = value.trim();
    if (!value && field.required) fail(400, field.label + "은(는) 필수 입력 항목입니다.");
    if (value) {
      if (value.length > (field.type === "long" ? 2000 : 300)) fail(400, field.label + " 입력값이 너무 깁니다.");
      if (field.type === "number" && (!/^[-+]?\d+(?:\.\d+)?$/.test(value) ||
          value.length > 32 || !Number.isFinite(Number(value)))) fail(400, field.label + " 숫자를 확인해 주세요.");
      if (field.type === "date" && (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
          !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) {
        fail(400, field.label + " 날짜를 확인해 주세요.");
      }
      if (field.type === "select" && !field.options.includes(value)) fail(400, field.label + " 선택값을 확인해 주세요.");
    }
    // 돈은 결재하는 사람이 읽기 쉽게 쉼표를 넣는다.
    if (value && field.type === "number" && /금액|비용|사례금|\(원\)/.test(field.label)) value = value.replace(/^([-+]?)(\d+)/, (_, sign, n) => sign + n.replace(/\B(?=(\d{3})+$)/g, ",")) + "원";
    return { field, value };
  });
  if (!body && !rows.some(row => row.value)) fail(400, "본문 또는 입력 항목에 내용을 작성해 주세요.");
  // 채우지 않은 빈 표는 결재 문서에 남기지 않는다.
  const filled = t => { const cells = [...t.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)]; return !cells.length || cells.some(x => /<img/i.test(x[1]) || x[1].replace(/<[^>]+>|&nbsp;|\s/g, "")) ? t : ""; };
  const html = body.startsWith("DWDOC1:") ? body.slice(7).replace(/<table[\s\S]*?<\/table>/g, filled) : safeText(body).replace(/\r?\n/g, "<br>");
  const table = '<h3>양식 입력 항목</h3><table><tbody>' + rows.map(({field,value}) =>
    '<tr><th>' + safeText(field.label) + '</th><td>' + safeText(value || "—").replace(/\r?\n/g, "<br>") + '</td></tr>'
  ).join("") + '</tbody></table>';
  const combined = "DWDOC1:" + table + html;
  if (combined.length > 20000) fail(400, "입력 항목을 포함한 본문은 20,000자 이하여야 합니다.");
  return combined;
}

export const approvalChainGuard = `NOT EXISTS (
  SELECT 1 FROM json_each(?) AS a
  WHERE NOT EXISTS (
    SELECT 1 FROM members AS member WHERE member.org_id=? AND member.user_id=a.value
      AND member.role IN ('admin','manager','finance')
  )
)`;

// The author's own step is skipped, except the head's final step when allowed.
export function templateChainFor(approvers, authorId, ownFinal) {
  return approvers.filter((id, i) => id !== authorId || (ownFinal && i === approvers.length - 1));
}
export async function templateChain(approvers, { user, settings, fail, validateApprovers }) {
  const chain = templateChainFor(approvers, user.id, !!settings && mayApproveOwn(settings, user.id));
  if (!chain.length) fail(400, "이 양식의 결재자가 본인뿐입니다. 기관 설정에서 결재자를 추가해 주세요.");
  await validateApprovers(chain);
  return chain;
}
// Rechecks the own-final rule inside the write, in case the setting changed after it was read.
export function ownFinalGuard(chain, org, authorId) {
  return chain.includes(authorId) ? {
    sql: ` AND EXISTS(SELECT 1 FROM org_settings WHERE org_id=? AND json_extract(body,'$.approval.headUserId')=?
      AND json_extract(body,'$.approval.selfFinal')=1)`, args: [org, authorId],
  } : { sql: "", args: [] };
}

// Binds: org, user, org, user.
const noApprovalDuties = `NOT EXISTS (
  SELECT 1 FROM documents AS d JOIN json_each(d.approvers) AS a
  WHERE d.org_id=? AND d.status='pending' AND a.key>=d.step AND a.value=?
) AND NOT EXISTS (
  SELECT 1 FROM approval_templates AS t JOIN json_each(t.approvers) AS a
  WHERE t.org_id=? AND a.value=?
)`;
// Binds: org, actor. Admins can now be released while their request is in flight.
const actorIsAdmin = "EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role='admin')";

export async function adminSettingsData({ all, org, m, user }) {
  const [departments, memberDepartments, templates] = await Promise.all([
    all("SELECT id,name,version FROM departments WHERE org_id=? ORDER BY name,id", org),
    all("SELECT user_id,department_id FROM member_departments WHERE org_id=?", org),
    all("SELECT id,name,kind,title,body,approvers,version FROM approval_templates WHERE org_id=? ORDER BY name,id", org),
  ]);
  const departmentId = memberDepartments.find(row => row.user_id === user.id)?.department_id ?? "";
  const decoded = templates.map(template => ({
    ...template, ...decodeTemplate(template.body), approvers: JSON.parse(template.approvers),
  }));
  return { departments, memberDepartments, templates: decoded.filter(template =>
    m.role === "admin" || mayUseTemplate(template, m.role, departmentId)) };
}

export async function adminSettingsAction(b, ctx) {
  const { q, one, db, org, m, user, now, uuid, fail, required, result } = ctx;
  const supported = ["admin_department_create", "admin_department_save", "admin_department_delete",
    "admin_member_save", "admin_grant", "admin_release", "admin_template_create", "admin_template_save", "admin_template_delete",
    "admin_template_submit"];
  if (!supported.includes(b.action)) return null;
  if (b.action !== "admin_template_submit" && m.role !== "admin") {
    fail(403, "기관 관리자만 설정을 변경할 수 있습니다.");
  }

  function checkedVersion() {
    if (!Number.isSafeInteger(b.version) || b.version < 1) fail(400, "설정 버전을 확인해 주세요.");
    return b.version;
  }

  const auditIfChanged = (action, detail, documentId = null) => q(
    `INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
     SELECT ?,?,?,?,?,?,? WHERE changes()=1`, uuid(), org, user.id, documentId, action, detail, now(),
  );

  async function save(stmt, audit, conflict, ...after) {
    const [outcome] = await db.batch([stmt, audit, ...after]);
    if (!outcome.meta.changes) fail(409, conflict);
  }

  switch (b.action) {
    case "admin_department_create": {
      const id = uuid();
      const name = required(b.name, 80, "부서 이름");
      await save(q("INSERT OR IGNORE INTO departments(org_id,id,name) VALUES(?,?,?)", org, id, name),
        auditIfChanged("부서 등록", name), "같은 이름의 부서가 이미 있습니다.");
      return result({ id }, 201);
    }
    case "admin_department_save": {
      const id = required(b.id, 80, "부서");
      const name = required(b.name, 80, "부서 이름");
      await save(q("UPDATE OR IGNORE departments SET name=?,version=version+1 WHERE org_id=? AND id=? AND version=?",
        name, org, id, checkedVersion()), auditIfChanged("부서 수정", name),
        "부서가 변경되었거나 같은 이름의 부서가 이미 있습니다.");
      return result({ ok: true });
    }
    case "admin_department_delete": {
      const id = required(b.id, 80, "부서");
      const department = await one("SELECT name FROM departments WHERE org_id=? AND id=?", org, id);
      if (!department) fail(404, "부서를 찾을 수 없습니다.");
      await save(q(`DELETE FROM departments WHERE org_id=? AND id=? AND version=?
        AND NOT EXISTS (SELECT 1 FROM member_departments WHERE org_id=? AND department_id=?)
        AND NOT EXISTS (SELECT 1 FROM approval_templates WHERE org_id=? AND ${templateScopeSQL}=?)`,
        org, id, checkedVersion(), org, id, org, id), auditIfChanged("부서 삭제", department.name),
        "배정된 직원 또는 연결된 결재 양식이 있거나 부서 설정이 변경되었습니다.");
      return result({ ok: true });
    }
    case "admin_member_save": {
      const userId = required(b.userId, 160, "직원");
      const target = await one("SELECT name,role FROM members WHERE org_id=? AND user_id=?", org, userId);
      if (!target) fail(404, "기관 직원을 찾을 수 없습니다.");
      if ((target.role === "admin") !== (b.role === "admin")) {
        fail(403, "기관 관리자 권한은 변경할 수 없습니다.");
      }
      if (target.role === "retired") fail(409, "퇴직 처리된 직원입니다. 직원 화면에서 먼저 복직 처리해 주세요.");
      if (b.role !== "admin" && !editableRoles.includes(b.role)) fail(400, "직원 역할을 확인해 주세요.");
      if (b.expectedRole !== target.role) fail(409, "직원 역할이 변경되었습니다. 새로고침해 주세요.");
      const departmentId = b.departmentId === "" ? "" : required(b.departmentId, 80, "배정할 부서");
      const expectedDepartmentId = b.expectedDepartmentId === "" ? "" : required(b.expectedDepartmentId, 80, "기존 부서");
      const department = departmentId
        ? await one("SELECT name FROM departments WHERE org_id=? AND id=?", org, departmentId)
        : null;
      if (departmentId && !department) fail(404, "부서를 찾을 수 없습니다.");

      const update = q(`UPDATE members SET role=?
        WHERE org_id=? AND user_id=? AND role=?
          AND COALESCE((SELECT department_id FROM member_departments WHERE org_id=? AND user_id=?),'')=?
          AND (?='' OR EXISTS (SELECT 1 FROM departments WHERE org_id=? AND id=?))
          AND (?<>'staff' OR role='staff' OR (${noApprovalDuties}))`, b.role, org, userId, b.expectedRole, org, userId, expectedDepartmentId,
      departmentId, org, departmentId, b.role, org, userId, org, userId);
      const audit = auditIfChanged("직원 설정 변경",
        `${target.name} · ${roleLabels[b.role]} · ${department?.name ?? "부서 미배정"}`);
      const assignment = departmentId
        ? q(`INSERT INTO member_departments(org_id,user_id,department_id) SELECT ?,?,? WHERE changes()=1
          ON CONFLICT(org_id,user_id) DO UPDATE SET department_id=excluded.department_id`, org, userId, departmentId)
        : q("DELETE FROM member_departments WHERE org_id=? AND user_id=? AND changes()=1", org, userId);
      const [outcome] = await db.batch([update, audit, assignment, clearLostHead(q, org, userId), ...endDelegations(ctx, userId)]);
      if (!outcome.meta.changes) {
        fail(409, "직원 설정이 변경되었거나 이 직원이 진행 중인 문서 또는 결재 양식에 지정되어 있습니다.");
      }
      return result({ ok: true });
    }
    case "admin_grant": {
      const userId = required(b.userId, 160, "직원");
      const target = await one("SELECT name,role FROM members WHERE org_id=? AND user_id=?", org, userId);
      if (!target) fail(404, "기관 직원을 찾을 수 없습니다.");
      if (target.role === "retired") fail(409, "퇴직 처리된 직원입니다. 직원 화면에서 먼저 복직 처리해 주세요.");
      if (target.role === "admin") fail(409, "이미 기관 관리자입니다.");
      if (b.expectedRole !== target.role) fail(409, "직원 역할이 변경되었습니다. 새로고침해 주세요.");
      await save(q(`UPDATE members SET role='admin' WHERE org_id=? AND user_id=? AND role=?
        AND role NOT IN ('admin','retired') AND ${actorIsAdmin}`, org, userId, b.expectedRole, org, user.id),
        auditIfChanged("관리자 지정", target.name), "직원 역할이 변경되었습니다. 새로고침해 주세요.");
      return result({ ok: true });
    }
    case "admin_release": {
      const userId = required(b.userId, 160, "직원");
      if (!editableRoles.includes(b.role)) fail(400, "새 권한을 확인해 주세요.");
      if (userId === user.id) fail(400, "본인의 관리자 권한은 해제할 수 없습니다. 다른 관리자에게 요청해 주세요.");
      const target = await one("SELECT name,role FROM members WHERE org_id=? AND user_id=?", org, userId);
      if (!target) fail(404, "기관 직원을 찾을 수 없습니다.");
      if (target.role !== "admin") fail(409, "기관 관리자가 아닙니다. 새로고침해 주세요.");
      await save(q(`UPDATE members SET role=? WHERE org_id=? AND user_id=? AND role='admin'
        AND (SELECT count(*) FROM members WHERE org_id=? AND role='admin')>=2 AND ${actorIsAdmin}
        AND (?<>'staff' OR (${noApprovalDuties}))`,
        b.role, org, userId, org, org, user.id, b.role, org, userId, org, userId),
        auditIfChanged("관리자 해제", `${target.name} · ${roleLabels[b.role]}`),
        b.role === "staff"
          ? "관리자 설정이 바뀌었거나 이 직원이 결재할 문서 또는 결재 양식이 남아 있습니다."
          : "관리자 설정이 변경되었습니다. 새로고침해 주세요.", clearLostHead(q, org, userId), ...endDelegations(ctx, userId));
      return result({ ok: true });
    }
    case "admin_template_create":
    case "admin_template_save": {
      const creating = b.action === "admin_template_create";
      const id = creating ? uuid() : required(b.id, 80, "결재 양식");
      const name = required(b.name, 80, "양식 이름");
      const title = required(b.title, 150, "기본 제목");
      const existing = creating ? null : await one("SELECT body FROM approval_templates WHERE org_id=? AND id=?", org, id);
      if (!creating && !existing) fail(404, "결재 양식을 찾을 수 없습니다.");
      const prior = decodeTemplate(existing?.body);
      const fields = b.fields === undefined ? prior.fields : normalizeFields(b.fields, fail, required);
      let allowedRoles = b.allowedRoles === undefined ? prior.allowedRoles : b.allowedRoles;
      if (!Array.isArray(allowedRoles) || allowedRoles.some(role => !allRoles.includes(role)) ||
          new Set(allowedRoles).size !== allowedRoles.length) fail(400, "양식 작성 권한을 확인해 주세요.");
      if (allowedRoles.length === allRoles.length) allowedRoles = [];
      const departmentId = b.departmentId === undefined ? prior.departmentId : b.departmentId;
      if (typeof departmentId !== "string" || departmentId.length > 80) fail(400, "작성 가능 부서를 확인해 주세요.");
      if (departmentId && !await one("SELECT 1 FROM departments WHERE org_id=? AND id=?", org, departmentId)) {
        fail(400, "기관의 작성 가능 부서를 지정해 주세요.");
      }
      const rawBody = fields.length && b.body === "" ? "" : required(b.body, 20000, "본문 양식");
      if (rawBody.startsWith(templateMarker)) fail(400, "지원하지 않는 본문 양식입니다.");
      const body = fields.length || allowedRoles.length || departmentId
        ? templateMarker + JSON.stringify({ body: rawBody, fields, allowedRoles, departmentId }) : rawBody;
      if (body.length > 30000) fail(400, "양식 입력 항목 또는 본문이 너무 깁니다.");
      if (!generalDocumentKinds.includes(b.kind)) fail(400, "문서 종류를 확인해 주세요.");
      if (!Array.isArray(b.approvers) || b.approvers.length < 1 || b.approvers.length > 8
        || b.approvers.some(id => typeof id !== "string" || !id) || new Set(b.approvers).size !== b.approvers.length) {
        fail(400, "서로 다른 결재자를 순서대로 지정해 주세요.");
      }
      const serialized = JSON.stringify(b.approvers);
      if (!await one(`SELECT 1 WHERE ${approvalChainGuard}`, serialized, org)) {
        fail(400, "기관의 승인 권한이 있는 직원만 결재자로 지정할 수 있습니다.");
      }
      const stmt = creating
        ? q(`INSERT OR IGNORE INTO approval_templates(org_id,id,name,kind,title,body,approvers)
            SELECT ?,?,?,?,?,?,? WHERE ${approvalChainGuard}
            AND (?='' OR EXISTS(SELECT 1 FROM departments WHERE org_id=? AND id=?))`,
            org, id, name, b.kind, title, body, serialized, serialized, org, departmentId, org, departmentId)
        : q(`UPDATE OR IGNORE approval_templates SET name=?,kind=?,title=?,body=?,approvers=?,version=version+1
            WHERE org_id=? AND id=? AND version=? AND ${approvalChainGuard}
            AND (?='' OR EXISTS(SELECT 1 FROM departments WHERE org_id=? AND id=?))`,
        name, b.kind, title, body, serialized, org, id, checkedVersion(), serialized, org, departmentId, org, departmentId);
      await save(stmt, auditIfChanged(creating ? "결재 양식 등록" : "결재 양식 수정", name),
        "현재 결재자 권한과 양식 이름을 확인해 주세요. 이미 변경된 양식이라면 새로고침해 주세요.");
      return result({ id }, creating ? 201 : 200);
    }
    case "admin_template_delete": {
      const id = required(b.id, 80, "결재 양식");
      const template = await one("SELECT name FROM approval_templates WHERE org_id=? AND id=?", org, id);
      if (!template) fail(404, "결재 양식을 찾을 수 없습니다.");
      await save(q("DELETE FROM approval_templates WHERE org_id=? AND id=? AND version=?", org, id, checkedVersion()),
        auditIfChanged("결재 양식 삭제", template.name), "결재 양식이 변경되었습니다.");
      return result({ ok: true });
    }
    case "admin_template_submit": {
      const templateId = required(b.templateId, 80, "결재 양식");
      const version = checkedVersion();
      const template = await one("SELECT name,body,approvers,version FROM approval_templates WHERE org_id=? AND id=?", org, templateId);
      if (!template) fail(404, "결재 양식을 찾을 수 없습니다.");
      if (template.version !== version) fail(409, "결재 양식이 변경되었습니다. 새로고침해 주세요.");
      const title = required(b.title, 150, "제목");
      const config = decodeTemplate(template.body);
      const department = await one("SELECT department_id FROM member_departments WHERE org_id=? AND user_id=?", org, user.id);
      if (!mayUseTemplate(config, m.role, department?.department_id ?? "")) fail(403, "이 결재 양식의 작성 권한이 없습니다.");
      const rawBody = config.fields.length && b.body === "" ? "" : required(b.body, 20000, "본문");
      const body = templateDocumentBody(config, rawBody, b.fieldValues, fail);
      const chain = await templateChain(JSON.parse(template.approvers), ctx);
      const serialized = JSON.stringify(chain);
      const own = ownFinalGuard(chain, org, user.id);

      const id = uuid();
      const time = now();
      await save(q(`INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
        SELECT ?,t.org_id,?,?,t.kind,?,'pending',?,0,1,?,?
        FROM approval_templates AS t WHERE t.org_id=? AND t.id=? AND t.version=? AND t.approvers=?
          AND ${approvalChainGuard}${own.sql}
          AND EXISTS(SELECT 1 FROM members AS author WHERE author.org_id=t.org_id AND author.user_id=?
             AND (?='[]' OR author.role IN (SELECT value FROM json_each(?))))
          AND (?='' OR EXISTS(SELECT 1 FROM member_departments WHERE org_id=t.org_id AND user_id=? AND department_id=?))`,
        id, user.id, title, body, serialized, time, time, org, templateId, version, template.approvers,
        serialized, org, ...own.args,
        user.id, JSON.stringify(config.allowedRoles), JSON.stringify(config.allowedRoles),
        config.departmentId, user.id, config.departmentId),
      auditIfChanged("문서 상신", template.name, id), "결재 양식 또는 결재자 권한이 변경되었습니다. 새로고침해 주세요.");
      return result({ id }, 201);
    }
  }
}
