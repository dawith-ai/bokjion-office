import {approvalChainGuard} from './admin-settings.mjs';
export async function operationsData({all,org,m,user}){
 const reviews=await all("SELECT r.id,r.metric_id,r.doc_id,r.version,d.status,r.created_at FROM metric_reviews r JOIN documents d ON d.id=r.doc_id AND d.org_id=r.org_id WHERE r.org_id=? ORDER BY r.created_at DESC",org);
 return {metricReviews:reviews}
}
export async function operationsAction(b,{q,one,db,org,m,user,now,uuid,log,fail,required,result,validateApprovers}){
 const check=(x,msg,status=400)=>{if(!x)fail(status,msg)};
 const n=(x,min,max,label)=>{check((typeof x==='string'&&x.trim()!==''||typeof x==='number')&&Number.isSafeInteger(Number(x))&&Number(x)>=min&&Number(x)<=max,label+' 값을 확인해 주세요.');return Number(x)};
 const condLog=(a,doc,detail)=>q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1",uuid(),org,user.id,doc,a,detail,now());
 if(b.action==='budget_transfer'){
  check(['admin','finance'].includes(m.role),'예산 전용 권한이 없습니다.',403);
  const load=id=>one("SELECT b.*,p.year FROM budget_lines b JOIN projects p ON p.org_id=b.org_id AND p.id=b.project_id WHERE b.org_id=? AND b.id=?",org,required(id,80,'예산 항목'));
  const from=await load(b.fromId),to=await load(b.toId);check(from&&to,'기관의 예산 항목을 선택하세요.',404);check(from.id!==to.id&&from.year===to.year&&from.fund===to.fund,'같은 회계연도 및 재원 내 다른 항목만 선택 가능합니다.');
  const amt=n(b.amount,1,1000000000000,'전용액'),fv=n(b.fromVersion,1,1000000000,'출발 버전'),tv=n(b.toVersion,1,1000000000,'대상 버전'),reason=required(b.reason,500,'전용 사유'),key=uuid(),t=now();
  const committed="COALESCE((SELECT SUM(e.amount) FROM expenses e JOIN documents d ON d.id=e.doc_id AND d.org_id=e.org_id WHERE e.line_id=budget_lines.id AND e.org_id=budget_lines.org_id AND (e.paid_at IS NOT NULL OR d.status IN ('pending','approved'))),0)";
  const r=await db.batch([
   q("UPDATE budget_lines SET current=current-?,version=version+1 WHERE org_id=? AND id=? AND version=? AND current-?>="+committed+" AND EXISTS(SELECT 1 FROM budget_lines t WHERE t.org_id=? AND t.id=? AND t.version=? AND t.current+?<=1000000000000) AND EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role IN ('admin','finance'))",amt,org,from.id,fv,amt,org,to.id,tv,amt,org,user.id),
   q("UPDATE budget_lines SET current=current+?,version=version+1 WHERE org_id=? AND id=? AND version=? AND changes()=1",amt,org,to.id,tv),
   q("INSERT INTO budget_changes SELECT ?,?,?,?,?,?,? WHERE changes()=1",uuid(),org,from.id,-amt,'전용 '+key.slice(0,8)+' / '+reason,user.id,t),
   q("INSERT INTO budget_changes SELECT ?,?,?,?,?,?,? WHERE changes()=1",uuid(),org,to.id,amt,'전용 '+key.slice(0,8)+' / '+reason,user.id,t),
   condLog('예산 전용',null,from.account+' → '+to.account+' / '+amt+'원')
  ]);
  check(r[0].meta.changes===1&&r[1].meta.changes===1,'가용 예산이 부족하거나 다른 변경이 먼저 처리되었습니다.',409);
  return result({ok:true});
 }
 if(b.action==='metric_review_submit'){
  const x=await one("SELECT m.*,p.owner_id,p.name project_name FROM metrics m JOIN projects p ON p.id=m.project_id AND p.org_id=m.org_id WHERE m.org_id=? AND m.id=?",org,required(b.metricId,80,'지표'));check(x,'성과지표를 찾을 수 없습니다.',404);
  check(['admin','manager'].includes(m.role)||x.owner_id===user.id,'사업 담당자 또는 관리자가 상신할 수 있습니다.',403);
  const version=n(b.version,1,1000000000,'버전');check(version===x.version,'성과지표가 변경되었습니다.',409);
  const chain=await validateApprovers(b.approvers),json=JSON.stringify(chain),doc=uuid(),review=uuid(),t=now();
  const title='성과실적 검토 · '+x.name,plan=JSON.parse(x.plan),actual=JSON.parse(x.actual);
  const body=[x.project_name+' / '+x.name+' ('+x.unit+')','검토 버전: '+x.version,'연 목표: '+plan.reduce((a,v)=>a+v,0),'실적 누계: '+actual.reduce((a,v)=>a+v,0),...plan.map((v,i)=>(i+1)+'월: 목표 '+v+', 실적 '+actual[i])].join('\n');
  const r=await db.batch([
   q("INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at) SELECT ?,?,?,?,'성과실적 검토',?,'pending',?,0,1,?,? WHERE EXISTS(SELECT 1 FROM metrics WHERE org_id=? AND id=? AND version=?) AND NOT EXISTS(SELECT 1 FROM metric_reviews r JOIN documents d ON d.id=r.doc_id AND d.org_id=r.org_id WHERE r.org_id=? AND r.metric_id=? AND r.version=? AND d.status IN ('pending','approved')) AND ("+approvalChainGuard+")",doc,org,user.id,title,body,json,t,t,org,x.id,version,org,x.id,version,json,org),
   q("INSERT INTO metric_reviews SELECT ?,?,?,?,?,?,?,? WHERE changes()=1",review,org,x.id,doc,version,x.plan,x.actual,t),
   condLog('성과실적 검토 상신',doc,x.name)
  ]);
  check(r[0].meta.changes===1,'이미 검토 중이거나 승인됐거나 결재선·데이터가 변경되었습니다.',409);return result({id:doc},201)
 }
 return null
}
