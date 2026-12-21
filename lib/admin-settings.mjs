import { generalDocumentKinds } from "./document-kinds.mjs";

const editableRoles = ["manager", "finance", "staff"];
const roleLabels = { admin: "기관 관리자", manager: "결재 관리자", finance: "회계 담당", staff: "일반 직원" };

export const approvalChainGuard = `NOT EXISTS (
  SELECT 1 FROM json_each(?) AS a
  WHERE NOT EXISTS (
    SELECT 1 FROM members AS member WHERE member.org_id=? AND member.user_id=a.value
      AND member.role IN ('admin','manager','finance')
  )
)`;

export async function adminSettingsData({ all, org }) {
  const [departments, memberDepartments, templates] = await Promise.all([
    all("SELECT id,name,version FROM departments WHERE org_id=? ORDER BY name,id", org),
    all("SELECT user_id,department_id FROM member_departments WHERE org_id=?", org),
    all("SELECT id,name,kind,title,body,approvers,version FROM approval_templates WHERE org_id=? ORDER BY name,id", org),
  ]);
  return { departments, memberDepartments, templates: templates.map(template => ({
    ...template,
    approvers: JSON.parse(template.approvers),
  })) };
}

export async function adminSettingsAction(b, ctx) {
  const { q, one, db, org, m, user, now, uuid, fail, required, result, validateApprovers } = ctx;
  const supported = ["admin_department_create", "admin_department_save", "admin_department_delete",
    "admin_member_save", "admin_template_create", "admin_template_save", "admin_template_delete",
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

  async function save(stmt, audit, conflict) {
    const [outcome] = await db.batch([stmt, audit]);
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
        AND NOT EXISTS (SELECT 1 FROM member_departments WHERE org_id=? AND department_id=?)`,
        org, id, checkedVersion(), org, id), auditIfChanged("부서 삭제", department.name),
        "배정된 직원이 있거나 부서 설정이 변경되었습니다.");
      return result({ ok: true });
    }
    case "admin_member_save": {
      const userId = required(b.userId, 160, "직원");
      const target = await one("SELECT name,role FROM members WHERE org_id=? AND user_id=?", org, userId);
      if (!target) fail(404, "기관 직원을 찾을 수 없습니다.");
      if ((target.role === "admin") !== (b.role === "admin")) {
        fail(403, "기관 관리자 권한은 변경할 수 없습니다.");
      }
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
          AND (?<>'staff' OR role='staff' OR (
            NOT EXISTS (
              SELECT 1 FROM documents AS d JOIN json_each(d.approvers) AS a
              WHERE d.org_id=? AND d.status='pending' AND a.key>=d.step AND a.value=?
            )
            AND NOT EXISTS (
              SELECT 1 FROM approval_templates AS t JOIN json_each(t.approvers) AS a
              WHERE t.org_id=? AND a.value=?
            )
          ))`, b.role, org, userId, b.expectedRole, org, userId, expectedDepartmentId,
      departmentId, org, departmentId, b.role, org, userId, org, userId);
      const audit = auditIfChanged("직원 설정 변경",
        `${target.name} · ${roleLabels[b.role]} · ${department?.name ?? "부서 미배정"}`);
      const assignment = departmentId
        ? q(`INSERT INTO member_departments(org_id,user_id,department_id) SELECT ?,?,? WHERE changes()=1
          ON CONFLICT(org_id,user_id) DO UPDATE SET department_id=excluded.department_id`, org, userId, departmentId)
        : q("DELETE FROM member_departments WHERE org_id=? AND user_id=? AND changes()=1", org, userId);
      const [outcome] = await db.batch([update, audit, assignment]);
      if (!outcome.meta.changes) {
        fail(409, "직원 설정이 변경되었거나 이 직원이 진행 중인 문서 또는 결재 양식에 지정되어 있습니다.");
      }
      return result({ ok: true });
    }
    case "admin_template_create":
    case "admin_template_save": {
      const creating = b.action === "admin_template_create";
      const id = creating ? uuid() : required(b.id, 80, "결재 양식");
      const name = required(b.name, 80, "양식 이름");
      const title = required(b.title, 150, "기본 제목");
      const body = required(b.body, 20000, "본문 양식");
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
            SELECT ?,?,?,?,?,?,? WHERE ${approvalChainGuard}`, org, id, name, b.kind, title, body, serialized, serialized, org)
        : q(`UPDATE OR IGNORE approval_templates SET name=?,kind=?,title=?,body=?,approvers=?,version=version+1
            WHERE org_id=? AND id=? AND version=? AND ${approvalChainGuard}`,
        name, b.kind, title, body, serialized, org, id, checkedVersion(), serialized, org);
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
      const template = await one("SELECT name,approvers,version FROM approval_templates WHERE org_id=? AND id=?", org, templateId);
      if (!template) fail(404, "결재 양식을 찾을 수 없습니다.");
      if (template.version !== version) fail(409, "결재 양식이 변경되었습니다. 새로고침해 주세요.");
      const title = required(b.title, 150, "제목");
      const body = required(b.body, 20000, "본문");
      await validateApprovers(JSON.parse(template.approvers));

      const id = uuid();
      const time = now();
      await save(q(`INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
        SELECT ?,t.org_id,?,?,t.kind,?,'pending',t.approvers,0,1,?,?
        FROM approval_templates AS t WHERE t.org_id=? AND t.id=? AND t.version=?
          AND ${approvalChainGuard}`, id, user.id, title, body, time, time, org, templateId, version, template.approvers, org),
      auditIfChanged("문서 상신", template.name, id), "결재 양식 또는 결재자 권한이 변경되었습니다. 새로고침해 주세요.");
      return result({ id }, 201);
    }
  }
}
