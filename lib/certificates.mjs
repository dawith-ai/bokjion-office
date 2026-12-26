// 재직증명서와 경력증명서. 결재를 받아야 증명서로 인쇄된다. 신청한 순간의 내용을 본문에 줄로 적어 둔다.
import { approvalChainGuard, ownFinalGuard } from './admin-settings.mjs';
import { validDay } from './work-rules.mjs';

export const certificateKinds = ['재직증명서', '경력증명서'];

export async function certificateAction(b, { q, one, db, org, m, user, now, uuid, fail, required, result, validateApprovers, attach }) {
  if (b.action !== 'certificate_submit') return null;
  if (!certificateKinds.includes(b.kind)) fail(400, '증명서 종류를 골라 주세요.');
  const admin = m.role === 'admin', userId = b.userId ? required(b.userId, 160, '직원') : user.id;
  if (userId !== user.id && !admin) fail(403, '다른 직원의 증명서는 기관 관리자만 신청할 수 있습니다.');
  const person = await one(`SELECT p.name,p.role,h.hire_date,t.title,dep.name AS department FROM members p
    LEFT JOIN member_hires h ON h.org_id=p.org_id AND h.user_id=p.user_id LEFT JOIN member_titles t ON t.org_id=p.org_id AND t.user_id=p.user_id
    LEFT JOIN member_departments md ON md.org_id=p.org_id AND md.user_id=p.user_id LEFT JOIN departments dep ON dep.org_id=md.org_id AND dep.id=md.department_id
    WHERE p.org_id=? AND p.user_id=?`, org, userId);
  if (!person) fail(404, '기관 직원을 찾을 수 없습니다.');
  const gone = person.role === 'retired', career = b.kind === '경력증명서';
  if (gone && !career) fail(400, '퇴직한 직원은 경력증명서만 만들 수 있습니다.');
  const today = new Date(Date.parse(now()) + 32400000).toISOString().slice(0, 10);
  const day = (x, label) => { if (!validDay(x) || x < '1950-01-01' || x > today) fail(400, label + '을 확인해 주세요. 오늘 이후 날짜는 넣을 수 없습니다.'); return x; };
  // 저장된 입사일이 먼저다. 없으면 관리자가 신청할 때 적는다.
  if (!person.hire_date && !admin) fail(400, '입사일이 등록되어 있지 않습니다. 기관 관리자에게 입사일 등록을 요청해 주세요.');
  const from = day(person.hire_date || b.hireDate, '입사일');
  const until = b.endDate ? admin && career ? day(b.endDate, '퇴사일') : fail(400, '퇴사일은 기관 관리자가 경력증명서에만 적을 수 있습니다.') : '';
  if (gone && !until) fail(400, '퇴직한 직원의 퇴사일을 넣어 주세요.');
  if (until && !gone) fail(400, '퇴사일은 퇴직 처리한 직원에게만 적습니다.');
  if (until && until < from) fail(400, '퇴사일이 입사일보다 이릅니다.');
  const optional = (x, n, label) => x === undefined || x === '' ? '' : required(x, n, label);
  const lines = [b.kind, '성명: ' + person.name.replace(/\s+/g, ' '), '입사일: ' + from, '퇴사일: ' + until,
    '소속: ' + (b.showPosition === true ? person.department ?? '' : ''), '직위: ' + (b.showPosition === true ? person.title ?? '' : ''),
    '담당 업무: ' + optional(b.duty, 100, '담당 업무'), '용도: ' + required(b.purpose, 100, '용도'), '제출처: ' + optional(b.submitTo, 100, '제출처')];
  const chain = await validateApprovers(b.approvers), encoded = JSON.stringify(chain), own = ownFinalGuard(chain, org, user.id), id = uuid(), time = now();
  const [made] = await db.batch([
    q(`INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
      SELECT ?,?,?,?,?,?,'pending',?,0,1,?,? WHERE EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role<>'retired' AND (?=? OR role='admin'))
        AND (${approvalChainGuard})${own.sql}`,
    id, org, user.id, b.kind + ' ' + person.name, b.kind, lines.join('\n'), encoded, time, time, org, user.id, userId, user.id, encoded, org, ...own.args),
    q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,?,'문서 상신','',? WHERE changes()=1", uuid(), org, user.id, id, time),
    ...attach(id),
  ]);
  if (!made.meta.changes) fail(409, '결재자 권한이 변경되었습니다. 다시 선택해 주세요.');
  return result({ id }, 201);
}
