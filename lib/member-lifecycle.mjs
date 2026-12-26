import { endDelegations } from "./delegations.mjs";
import { clearLostHead, dropLetterClerk } from "./org-settings.mjs";

// Retiring keeps the member row, so documents and records keep their names.
// Access is refused in office.mjs, where every request resolves its member.
export const retiredRole = "retired";
const roleLabels = { manager: "결재 관리자", finance: "회계 담당", staff: "일반 직원" };

export async function memberLifecycleAction(b, ctx) {
  if (b.action !== "member_retire" && b.action !== "member_restore") return null;
  const { q, one, db, org, m, user, now, uuid, fail, required, result } = ctx;
  if (m.role !== "admin") fail(403, "기관 관리자만 직원을 퇴직 또는 복직 처리할 수 있습니다.");
  const userId = required(b.userId, 160, "직원");
  if (b.action === "member_retire" && userId === user.id) fail(400, "본인은 퇴직 처리할 수 없습니다.");
  const target = await one("SELECT name,role FROM members WHERE org_id=? AND user_id=?", org, userId);
  if (!target) fail(404, "기관 직원을 찾을 수 없습니다.");

  const save = async (update, action, detail) => {
    const [outcome] = await db.batch([update, q(
      `INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
       SELECT ?,?,?,NULL,?,?,? WHERE changes()=1`, uuid(), org, user.id, action, detail, now()), clearLostHead(q, org, userId), dropLetterClerk(q, org, userId), ...endDelegations(ctx, userId)]);
    return outcome.meta.changes;
  };

  if (b.action === "member_restore") {
    if (!Object.hasOwn(roleLabels, b.role)) fail(400, "직원 역할을 확인해 주세요.");
    const restored = await save(
      q("UPDATE members SET role=? WHERE org_id=? AND user_id=? AND role='retired'", b.role, org, userId),
      "직원 복직 처리", `${target.name} · ${roleLabels[b.role]}`);
    if (!restored) fail(409, "퇴직 처리된 직원이 아닙니다. 새로고침해 주세요.");
    return result({ ok: true });
  }

  if (target.role === "admin") fail(403, "기관 관리자는 퇴직 처리할 수 없습니다.");
  if (target.role === retiredRole || b.expectedRole !== target.role) {
    fail(409, "직원 역할이 변경되었습니다. 새로고침해 주세요.");
  }
  // Same conditions as lowering a role to staff in admin-settings.mjs.
  const retired = await save(q(`UPDATE members SET role='retired'
    WHERE org_id=? AND user_id=? AND role=? AND role NOT IN ('admin','retired')
      AND NOT EXISTS (
        SELECT 1 FROM documents AS d JOIN json_each(d.approvers) AS a
        WHERE d.org_id=? AND d.status='pending' AND a.key>=d.step AND a.value=?
      )
      AND NOT EXISTS (
        SELECT 1 FROM approval_templates AS t JOIN json_each(t.approvers) AS a
        WHERE t.org_id=? AND a.value=?
      )`, org, userId, b.expectedRole, org, userId, org, userId),
  "직원 퇴직 처리", `${target.name} · 이전 역할 ${roleLabels[target.role] ?? target.role}`);
  if (!retired) {
    fail(409, "이 직원이 결재할 문서가 남아 있거나 결재 양식에 지정되어 있습니다. 결재선을 정리한 뒤 다시 시도해 주세요.");
  }
  const { n } = await one("SELECT COUNT(*) AS n FROM projects WHERE org_id=? AND owner_id=?", org, userId);
  return result({ ok: true, ownedProjects: n });
}
