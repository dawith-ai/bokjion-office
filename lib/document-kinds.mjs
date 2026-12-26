import {deputyReadable} from './delegations.mjs';
export const generalDocumentKinds = [
  "일반 기안", "업무 협조", "사업 계획서", "사업 결과보고", "업무일지", "회의록", "공문",
];
// 회계 담당자가 증빙을 보고 처리해야 하는 문서.
export const moneyKinds=["지출 품의","지출 결의","수입 결의"];
export const moneyKindSql="d.kind IN ('"+moneyKinds.join("','")+"')";
// 지출 결의를 결재하거나 대신 결재하는 사람은 바탕이 된 품의서와 거기 붙은 영수증을 본다. 회수·반려된 결의로는 보지 못한다. Binds: user 세 번.
export const resolutionApprover=`(d.kind='지출 품의' AND EXISTS(SELECT 1 FROM expenses xe JOIN resolutions xr ON xr.org_id=xe.org_id AND xr.expense_id=xe.id JOIN documents xd ON xd.org_id=xr.org_id AND xd.id=xr.doc_id
 WHERE xe.org_id=d.org_id AND xe.doc_id=d.id AND xd.status IN ('pending','approved') AND (EXISTS(SELECT 1 FROM json_each(xd.approvers) WHERE value=?) OR ${deputyReadable.replace(/\bd\./g,'xd.')})))`;
// 기관이 정한 공문 대장 담당자. 받은 공문과 결재가 끝난 공문을 본다. Binds: user.
export const letterClerk="((d.kind='공문 접수' OR d.kind='공문' AND d.status='approved') AND EXISTS(SELECT 1 FROM org_settings ls,json_each(CASE WHEN json_valid(ls.body) THEN ls.body ELSE '{}' END,'$.letterClerks') lc WHERE ls.org_id=d.org_id AND lc.value=?))";
