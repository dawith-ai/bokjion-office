// Month of the work's start date, not payroll period. Closing is transactional:
// SQL guard prevents racing pending work and all write paths are protected by DB triggers.
export async function hrClosure(ctx,month){
 const {one,org,m}=ctx;
 const row=await one('SELECT status,version,actor_id,changed_at,reason FROM hr_month_closures WHERE org_id=? AND month=?',org,month);
 return row?m.role==='admin'?row:{status:row.status,version:row.version,changed_at:row.changed_at}:{status:'open',version:0};
}
export async function hrCloseAction(b,ctx){
 if(!['hr_month_close','hr_month_reopen'].includes(b.action))return null;
 const {q,one,db,org,m,user,now,uuid,fail,result,required}=ctx;
 if(m.role!=='admin')fail(403,'기관 관리자만 월 마감 상태를 변경할 수 있습니다.');
 const month=required(b.month,7,'조회 월'),reason=required(b.reason,500,'처리 사유');
 const current=new Date(Date.now()+32400000).toISOString().slice(0,7);
 if(!/^(20\d{2}|2100)-(0[1-9]|1[012])$/.test(month)||month>=current)fail(400,'한국 시간 기준 지난 달만 마감할 수 있습니다.');
 if(!Number.isInteger(b.version)||b.version<0)fail(400,'최신 마감 상태를 확인하세요.');
 const closing=b.action==='hr_month_close';
 const status=closing?'closed':'open', prior=closing?'open':'closed';
 // Period guard matches the month-summary source: open/invalid clocks, queued
 // approvals, missing approved overtime reports, unapplied corrections, mode.
 const guard=closing?`AND NOT EXISTS(SELECT 1 FROM attendance a WHERE a.org_id=? AND substr(a.work_date,1,7)=?
   AND (a.check_out IS NULL OR julianday(a.check_in) IS NULL OR julianday(a.check_out) IS NULL OR julianday(a.check_out)<julianday(a.check_in)))
 AND NOT EXISTS(SELECT 1 FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id
   WHERE h.org_id=? AND substr(h.work_date,1,7)=? AND (d.status='pending' OR
     (h.type='overtime' AND d.status='approved' AND NOT EXISTS(SELECT 1 FROM hr_requests r JOIN documents rd ON rd.id=r.doc_id AND rd.org_id=r.org_id WHERE r.org_id=h.org_id AND r.parent_id=h.id AND r.type='report' AND rd.status='approved')) OR
     (h.type='report' AND d.status='approved' AND NOT EXISTS(SELECT 1 FROM overtime_modes o WHERE o.org_id=h.org_id AND o.user_id=h.user_id AND o.month=substr(h.work_date,1,7) AND o.mode IN ('pay','time_off')))))
 AND NOT EXISTS(SELECT 1 FROM hr_requests h JOIN leave_cancellations c ON c.org_id=h.org_id AND c.request_id=h.id JOIN documents d ON d.org_id=c.org_id AND d.id=c.doc_id
   WHERE h.org_id=? AND substr(h.work_date,1,7)=? AND d.status='pending')
 AND NOT EXISTS(SELECT 1 FROM attendance_corrections a JOIN documents d ON d.id=a.doc_id AND d.org_id=a.org_id
   WHERE a.org_id=? AND substr(a.work_date,1,7)=? AND (d.status='pending' OR (d.status='approved' AND a.applied_at IS NULL)))`:'';
 const stmt=q(`INSERT INTO hr_month_closures(org_id,month,status,version,actor_id,changed_at,reason)
 SELECT ?,?,?,?, ?,?,? WHERE EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role='admin')
 AND ?=coalesce((SELECT version FROM hr_month_closures WHERE org_id=? AND month=?),0)
 AND ?=coalesce((SELECT status FROM hr_month_closures WHERE org_id=? AND month=?),'open')
 ${guard} ON CONFLICT(org_id,month) DO UPDATE SET status=excluded.status,version=excluded.version,actor_id=excluded.actor_id,changed_at=excluded.changed_at,reason=excluded.reason`,
 org,month,status,b.version+1,user.id,now(),reason,org,user.id,b.version,org,month,prior,org,month,...(closing?[org,month,org,month,org,month,org,month]:[]));
 const [change]=await db.batch([stmt,q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
 SELECT ?,?,?,NULL,?,?,? WHERE changes()=1`,uuid(),org,user.id,closing?'근태 월 마감':'근태 재개',JSON.stringify({month,reason,version:b.version+1}),now())]);
 if(!change.meta.changes)fail(409,'최신 상태 또는 미처리 근태·초과근무·정정·보상 방식을 확인해 주세요.');
 return result({ok:true,closure:await hrClosure(ctx,month)});
}
