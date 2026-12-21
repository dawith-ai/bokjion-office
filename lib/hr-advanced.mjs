import { approvalChainGuard } from './admin-settings.mjs';

const activeLeave = `SELECT h.user_id, CAST(substr(h.work_date,1,4) AS INTEGER) year,
  h.minutes, d.status FROM hr_requests h JOIN documents d
  ON d.id=h.doc_id AND d.org_id=h.org_id
  WHERE h.org_id=? AND h.type='leave' AND d.status IN ('pending','approved')`;
const used = `(SELECT coalesce(sum(minutes),0) FROM (${activeLeave}) WHERE user_id=? AND year=?)`;
const report = `SELECT h.user_id,substr(h.work_date,1,7) month,count(*) reports,sum(h.minutes) minutes
  FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id
  WHERE h.org_id=? AND h.type='report' AND d.status='approved' GROUP BY 1,2`;

export async function hrAdvancedData({all,org,m,user}) {
  const scope=[user.id,m.role];
  const [balances,corrections,monthly]=await Promise.all([
    all(`WITH requests AS (${activeLeave}), grants AS (SELECT * FROM leave_allocations WHERE org_id=?),
      years AS (SELECT user_id,year FROM requests UNION SELECT user_id,year FROM grants)
      SELECT y.user_id,y.year,g.minutes allocated,coalesce(g.version,0) version,
      sum(CASE WHEN r.status='approved' THEN r.minutes ELSE 0 END) approved,
      sum(CASE WHEN r.status='pending' THEN r.minutes ELSE 0 END) pending,
      g.minutes-coalesce(sum(r.minutes),0) remaining
      FROM years y LEFT JOIN grants g USING(user_id,year) LEFT JOIN requests r USING(user_id,year)
      WHERE y.user_id=? OR ?='admin' GROUP BY y.user_id,y.year ORDER BY y.year DESC`,org,org,...scope),
    all(`SELECT c.*,d.status FROM attendance_corrections c JOIN documents d
      ON d.id=c.doc_id AND d.org_id=c.org_id WHERE c.org_id=? AND (c.user_id=? OR ?='admin'
      OR EXISTS(SELECT 1 FROM json_each(d.approvers) WHERE value=?)) ORDER BY d.created_at DESC`,
      org,...scope,user.id),
    all(`SELECT r.*,o.mode,coalesce(o.version,0) version FROM (${report}) r
      LEFT JOIN overtime_modes o ON o.org_id=? AND o.user_id=r.user_id AND o.month=r.month
      WHERE r.user_id=? OR ?='admin' ORDER BY r.month DESC`,org,org,...scope),
  ]);
  return {hrAdvanced:{balances,corrections,monthly}};
}

export async function hrAdvancedAction(b,{q,one,db,org,m,user,now,uuid,fail,required,result,validateApprovers}) {
  const uid=user.id;
  const check=(ok,msg,status=400)=>{if(!ok)fail(status,msg)};
  const admin=()=>check(m.role==='admin','관리자 권한이 필요합니다.',403);
  const int=(v,max)=>{check(/^\d+$/.test(String(v)) && ['string','number'].includes(typeof v)
    && Number(v)<=max,'숫자 범위를 확인해 주세요.');return Number(v)};
  const audit=(label,id,detail='')=>q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
    SELECT ?,?,?,?,?,?,? WHERE changes()=1`,uuid(),org,uid,id,label,detail,now());
  async function write(stmts,msg,id) {
    const [first]=await db.batch(stmts);
    check(first.meta.changes===1,msg,409);
    return id?result({id},201):result({ok:true});
  }
  if(b.action==='hr_allocate'||b.action==='hr_mode') {
    admin();
    const target=required(b.userId,100,'직원'),version=int(b.version,2147483647);
    const reason=required(b.reason,500,'설정 사유');
    const member=`EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=?)`;
    if(b.action==='hr_allocate'){
      const year=int(b.year,2100),minutes=int(b.minutes,527040);
      check(year>=2000,'연도를 확인해 주세요.');
      const stmt=q(`INSERT INTO leave_allocations(org_id,user_id,year,minutes,version)
        SELECT ?,?,?,?,1 WHERE ${member} AND ?>=${used}
        AND ?=coalesce((SELECT version FROM leave_allocations WHERE org_id=? AND user_id=? AND year=?),0)
        ON CONFLICT(org_id,user_id,year) DO UPDATE SET minutes=excluded.minutes,version=version+1`,
        org,target,year,minutes,org,target,minutes,org,target,year,version,org,target,year);
      return write([stmt,audit('연차 부여량 설정',null,JSON.stringify({target,year,minutes,version,reason}))],
        '직원과 최신 부여량을 확인해 주세요. 승인·대기 합계보다 적게 설정할 수 없습니다.');
    }
    const month=required(b.month,7,'월'),mode=required(b.mode,16,'보상 방식');
    check(/^\d{4}-(0[1-9]|1[012])$/.test(month)&&['pay','time_off','review'].includes(mode),'월과 보상 방식을 확인해 주세요.');
    const stmt=q(`INSERT INTO overtime_modes(org_id,user_id,month,mode,version)
      SELECT ?,?,?,?,1 WHERE ${member} AND EXISTS(SELECT 1 FROM (${report}) WHERE user_id=? AND month=?)
      AND ?=coalesce((SELECT version FROM overtime_modes WHERE org_id=? AND user_id=? AND month=?),0)
      ON CONFLICT(org_id,user_id,month) DO UPDATE SET mode=excluded.mode,version=version+1`,
      org,target,month,mode,org,target,org,target,month,version,org,target,month);
    return write([stmt,audit('초과근무 보상 방식 설정',null,JSON.stringify({target,month,mode,version,reason}))],
      '승인된 결과보고와 최신 설정을 확인해 주세요.');
  }
  if(b.action==='hr_correction_apply'){
    admin();
    const id=required(b.id,80,'문서 번호');
    // Compare the approved snapshot against the current clock record inside the write.
    const apply=q(`INSERT INTO attendance(org_id,user_id,work_date,check_in,check_out)
      SELECT c.org_id,c.user_id,c.work_date,c.new_in,c.new_out FROM attendance_corrections c
      JOIN documents d ON d.org_id=c.org_id AND d.id=c.doc_id
      LEFT JOIN attendance a ON a.org_id=c.org_id AND a.user_id=c.user_id AND a.work_date=c.work_date
      WHERE c.org_id=? AND c.doc_id=? AND d.status='approved' AND c.applied_at IS NULL
      AND c.old_in IS a.check_in AND c.old_out IS a.check_out
      AND NOT EXISTS(SELECT 1 FROM attendance x WHERE x.org_id=c.org_id AND x.user_id=c.user_id
        AND x.work_date<>c.work_date AND x.check_in<c.new_out AND (x.check_out IS NULL OR x.check_out>c.new_in))
      ON CONFLICT(org_id,user_id,work_date) DO UPDATE SET check_in=excluded.check_in,check_out=excluded.check_out`,org,id);
    return write([apply,q(`UPDATE attendance_corrections SET applied_at=?,applied_by=?
      WHERE org_id=? AND doc_id=? AND changes()=1`,now(),uid,org,id),audit('근태 정정 반영',id)],
      '결재 상태와 반영 여부를 확인해 주세요. 원본이 변경되었거나 다른 출퇴근 기록과 겹치면 새로 상신해 주세요.');
  }
  const leave=b.action==='hr_submit'&&b.type==='leave';
  if(!leave&&b.action!=='hr_correction')return null;
  const day=required(b.workDate,10,'일자'),year=Number(day.slice(0,4));
  const midnight=Date.parse(day+'T00:00:00Z');
  check(/^\d{4}-\d\d-\d\d$/.test(day)&&year>=2000&&year<=2100&&Number.isFinite(midnight)
    &&new Date(midnight).toISOString().startsWith(day),'일자를 확인해 주세요.');
  const time=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  check(time(b.start)&&time(b.end)&&b.start!==b.end,'시작·종료 시각을 확인해 주세요.');
  const next=b.end<b.start;
  const start=day+'T'+b.start,end=(next?new Date(midnight+86400000).toISOString().slice(0,10):day)+'T'+b.end;
  const from=new Date(start+'+09:00'),to=new Date(end+'+09:00');
  const reason=required(b.reason,2000,'사유');
  const chain=JSON.stringify(await validateApprovers(b.approvers)),id=uuid();
  const doc=(kind,body,guard,...args)=>q(`INSERT INTO documents
    (id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
    SELECT ?,?,?,?,?,?,'pending',?,0,1,?,? WHERE (${approvalChainGuard}) AND ${guard}`,
    id,org,uid,kind+' '+day,kind,body,chain,now(),now(),chain,org,...args);
  if(leave){
    const br=int(b.breakMinutes,1439),minutes=(to-from)/60000-br;
    check(minutes>0,'휴게시간을 확인해 주세요.');
    const body=`연차 신청 (한국 시간)\n${start} ~ ${end}\n휴게 ${br}분 / ${year}년 연차 ${minutes}분\n${reason}`;
    const request=doc('휴가 신청',body,`EXISTS(SELECT 1 FROM leave_allocations l
      WHERE l.org_id=? AND l.user_id=? AND l.year=? AND l.minutes>=?+${used})
      AND NOT EXISTS(SELECT 1 FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id
        WHERE h.org_id=? AND h.user_id=? AND h.type IN ('overtime','leave','report')
        AND d.status IN ('approved','pending') AND h.start<? AND h.end>?)`,
      org,uid,year,minutes,org,uid,year,org,uid,end,start);
    return write([request,q(`INSERT INTO hr_requests
      (id,org_id,user_id,doc_id,type,work_date,start,end,break_minutes,minutes,parent_id)
      SELECT ?,?,?,?,'leave',?,?,?,?,?,NULL WHERE changes()=1`,
      uuid(),org,uid,id,day,start,end,br,minutes),audit('휴가 신청',id)],
      '연차가 미설정 또는 부족하거나 신청 시간이 겹칩니다. 잔액과 결재선을 확인해 주세요.',id);
  }
  check(+to<=Date.now(),'근무가 끝난 뒤 정정을 신청해 주세요.');
  const old=await one('SELECT * FROM attendance WHERE org_id=? AND user_id=? AND work_date=?',org,uid,day);
  const oldIn=old?.check_in??null,oldOut=old?.check_out??null;
  const newIn=from.toISOString(),newOut=to.toISOString();
  check(oldIn!==newIn||oldOut!==newOut,'변경할 시각을 입력해 주세요.');
  const kst=v=>v?new Date(Date.parse(v)+32400000).toISOString().slice(0,19):'미기록';
  const body=`근태 정정 (한국 시간)\n기존 ${kst(oldIn)} ~ ${kst(oldOut)}\n변경 ${start} ~ ${end}\n${reason}`;
  const request=doc('근태 정정',body,`NOT EXISTS(SELECT 1 FROM attendance_corrections c
    JOIN documents d ON d.id=c.doc_id AND d.org_id=c.org_id
    WHERE c.org_id=? AND c.user_id=? AND c.work_date=? AND d.status='pending')`,org,uid,day);
  return write([request,q(`INSERT INTO attendance_corrections
    (doc_id,org_id,user_id,work_date,old_in,old_out,new_in,new_out)
    SELECT ?,?,?,?,?,?,?,? WHERE changes()=1`,id,org,uid,day,oldIn,oldOut,newIn,newOut),
    audit('근태 정정 신청',id)],'같은 날 대기 중인 정정 신청과 결재선을 확인해 주세요.',id);
}
