import {hrClosure,hrCloseAction} from './hr-close.mjs';
import { approvalChainGuard, ownFinalGuard } from './admin-settings.mjs';

import { currentWeek } from './work-week.mjs';
import { addDays, leaveYearJoin, leaveYearOf, leaveYearSql, ownDayMinutes, planFor, workMinutes } from './work-rules.mjs';
import { cancelPending, isAnnual, notCancelled } from './leave-types.mjs';
import { rosterRows } from './work-roster.mjs';
import { loadOrgSettings } from './org-settings.mjs';

const activeLeave = `SELECT h.user_id, ${leaveYearSql} year,
  h.minutes, d.status FROM hr_requests h JOIN documents d
  ON d.id=h.doc_id AND d.org_id=h.org_id ${leaveYearJoin}
  WHERE h.org_id=? AND h.type='leave' AND d.status IN ('pending','approved') AND ${notCancelled('h')} AND ${isAnnual('h')}`;
// Binds: org, user, year.
export const usedLeave = `(SELECT coalesce(sum(minutes),0) FROM (${activeLeave}) WHERE user_id=? AND year=?)`;
// 한 종류의 휴가를 그해에 쓴 시간. 종류를 지웠다가 같은 이름으로 다시 만들어도 이어서 센다.
// 11시간이나 24시간 근무조도 하루는 하루로 센다. Binds: 하루의 분, org, user, type, name, year.
const usedKind = `(SELECT coalesce(sum(min(h.minutes,?)),0) FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id
  JOIN leave_details t ON t.org_id=h.org_id AND t.doc_id=h.doc_id ${leaveYearJoin}
  WHERE h.org_id=? AND h.user_id=? AND (t.type_id=? OR t.name=?) AND ${leaveYearSql}=? AND h.type='leave' AND d.status IN ('pending','approved') AND ${notCancelled('h')})`;
const report = `SELECT h.user_id,substr(h.work_date,1,7) month,count(*) reports,sum(h.minutes) minutes
  FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id
  WHERE h.org_id=? AND h.type='report' AND d.status='approved' GROUP BY 1,2`;

export async function hrAdvancedData({all,one,org,m,user}) {
  const scope=[user.id,m.role];
  const [balances,corrections,monthly,week]=await Promise.all([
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
    currentWeek({all,one,org,m,user}),
  ]);
  // 입사일 기준이면 화면이 직원마다 지금의 연차 기간을 찾을 수 있게 입사일을 함께 보낸다.
  const {settings}=await loadOrgSettings({one,org}),leaveHires=settings.leaveRule.basis!=='hire'?[]:
    await all("SELECT user_id,hire_date FROM member_hires WHERE org_id=? AND (user_id=? OR ?='admin')",org,...scope);
  return {hrAdvanced:{balances,corrections,monthly,week,leaveHires}};
}

// Monthly reconciliation reads the entire selected month in one SQL snapshot.
// Attendance is elapsed time, not break-adjusted or legally payable work time.
async function monthlySummary({all,org,m,user,month}) {
  const rows=await all(`WITH period AS (
      SELECT ? org_id, ? caller_id, ? caller_role, ? month,
        ?||'-01' first_day,date(?||'-01','+1 month') next_day
    ), staff AS (
      SELECT member.user_id,member.name,dep.name department FROM members member JOIN period p ON member.org_id=p.org_id
      LEFT JOIN member_departments md ON md.org_id=p.org_id AND md.user_id=member.user_id
      LEFT JOIN departments dep ON dep.org_id=p.org_id AND dep.id=md.department_id
      WHERE member.user_id=p.caller_id OR (p.caller_role='admin' AND EXISTS(
        SELECT 1 FROM members actor WHERE actor.org_id=p.org_id AND actor.user_id=p.caller_id AND actor.role='admin'))
    ), clock AS (
      SELECT a.user_id,count(*) recorded_days,
        sum(CASE WHEN julianday(a.check_in) IS NOT NULL AND julianday(a.check_out)>=julianday(a.check_in) THEN 1 ELSE 0 END) complete_days,
        sum(CASE WHEN julianday(a.check_in) IS NOT NULL AND a.check_out IS NULL THEN 1 ELSE 0 END) open_days,
        sum(CASE WHEN julianday(a.check_in) IS NULL OR (a.check_out IS NOT NULL AND
          (julianday(a.check_out) IS NULL OR julianday(a.check_out)<julianday(a.check_in))) THEN 1 ELSE 0 END) invalid_days,
        sum(CASE WHEN julianday(a.check_out)>=julianday(a.check_in) THEN
          CAST(round((julianday(a.check_out)-julianday(a.check_in))*86400000)/60000 AS INTEGER) ELSE 0 END) elapsed_minutes
      FROM attendance a JOIN period p ON a.org_id=p.org_id
      JOIN staff s ON s.user_id=a.user_id
      WHERE a.work_date>=p.first_day AND a.work_date<p.next_day GROUP BY a.user_id
    ), requests AS (
      SELECT h.user_id,
        sum(CASE WHEN h.type='leave' AND d.status='approved' THEN h.minutes ELSE 0 END) leave_approved_minutes,
        sum(CASE WHEN h.type='leave' AND d.status='approved' AND NOT ${isAnnual('h')} THEN h.minutes ELSE 0 END) other_leave_minutes,
        count(DISTINCT CASE WHEN h.type='leave' AND d.status='approved' AND ${cancelPending('h')} THEN h.doc_id END) leave_cancel_pending_count,
        sum(CASE WHEN h.type='leave' AND d.status='pending' THEN h.minutes ELSE 0 END) leave_pending_minutes,
        count(DISTINCT CASE WHEN h.type='leave' AND d.status='pending' THEN h.doc_id END) leave_pending_count,
        sum(CASE WHEN h.type='overtime' AND d.status='approved' THEN 1 ELSE 0 END) overtime_approved_count,
        sum(CASE WHEN h.type='overtime' AND d.status='approved' THEN h.minutes ELSE 0 END) overtime_approved_minutes,
        sum(CASE WHEN h.type='overtime' AND d.status='pending' THEN 1 ELSE 0 END) overtime_pending_count,
        sum(CASE WHEN h.type='overtime' AND d.status='pending' THEN h.minutes ELSE 0 END) overtime_pending_minutes,
        sum(CASE WHEN h.type='report' AND d.status='approved' THEN 1 ELSE 0 END) report_approved_count,
        sum(CASE WHEN h.type='report' AND d.status='approved' THEN h.minutes ELSE 0 END) report_approved_minutes,
        sum(CASE WHEN h.type='report' AND d.status='pending' THEN 1 ELSE 0 END) report_pending_count,
        sum(CASE WHEN h.type='report' AND d.status='pending' THEN h.minutes ELSE 0 END) report_pending_minutes,
        sum(CASE WHEN h.type='overtime' AND d.status='approved' AND NOT EXISTS(
          SELECT 1 FROM hr_requests child JOIN documents cd ON cd.org_id=child.org_id AND cd.id=child.doc_id
          WHERE child.org_id=h.org_id AND child.user_id=h.user_id AND child.parent_id=h.id AND child.type='report'
          AND cd.status IN ('pending','approved')) THEN 1 ELSE 0 END) awaiting_report_count
      FROM hr_requests h JOIN documents d ON d.org_id=h.org_id AND d.id=h.doc_id
      JOIN period p ON h.org_id=p.org_id JOIN staff s ON s.user_id=h.user_id
      WHERE h.work_date>=p.first_day AND h.work_date<p.next_day AND ${notCancelled('h')} GROUP BY h.user_id
    ), correction AS (
      SELECT c.user_id,
        sum(CASE WHEN d.status='pending' THEN 1 ELSE 0 END) correction_pending_count,
        sum(CASE WHEN d.status='approved' AND c.applied_at IS NOT NULL THEN 1 ELSE 0 END) correction_applied_count,
        sum(CASE WHEN d.status='approved' AND c.applied_at IS NULL THEN 1 ELSE 0 END) correction_unapplied_count,
        sum(CASE WHEN d.status='approved' AND c.applied_at IS NULL AND (
          NOT (c.old_in IS a.check_in AND c.old_out IS a.check_out) OR
          EXISTS(SELECT 1 FROM attendance overlap WHERE overlap.org_id=c.org_id
            AND overlap.user_id=c.user_id AND overlap.work_date<>c.work_date
            AND overlap.check_in<c.new_out AND (overlap.check_out IS NULL AND overlap.work_date>c.work_date OR overlap.check_out>c.new_in))
        ) THEN 1 ELSE 0 END) correction_conflict_count
      FROM attendance_corrections c JOIN documents d ON d.org_id=c.org_id AND d.id=c.doc_id
      JOIN period p ON c.org_id=p.org_id JOIN staff s ON s.user_id=c.user_id
      LEFT JOIN attendance a ON a.org_id=c.org_id AND a.user_id=c.user_id AND a.work_date=c.work_date
      WHERE c.work_date>=p.first_day AND c.work_date<p.next_day GROUP BY c.user_id
    )
    SELECT s.user_id,s.name,s.department,coalesce(c.recorded_days,0) recorded_days,
      coalesce(c.complete_days,0) complete_days,coalesce(c.open_days,0) open_days,
      coalesce(c.invalid_days,0) invalid_days,coalesce(c.elapsed_minutes,0) elapsed_minutes,
      coalesce(r.leave_approved_minutes,0) leave_approved_minutes,coalesce(r.other_leave_minutes,0) other_leave_minutes,
      coalesce(r.leave_cancel_pending_count,0) leave_cancel_pending_count,
      coalesce(r.leave_pending_minutes,0) leave_pending_minutes,coalesce(r.leave_pending_count,0) leave_pending_count,
      coalesce(r.overtime_approved_count,0) overtime_approved_count,
      coalesce(r.overtime_approved_minutes,0) overtime_approved_minutes,
      coalesce(r.overtime_pending_count,0) overtime_pending_count,coalesce(r.overtime_pending_minutes,0) overtime_pending_minutes,
      coalesce(r.report_approved_count,0) report_approved_count,coalesce(r.report_approved_minutes,0) report_approved_minutes,
      coalesce(r.report_pending_count,0) report_pending_count,coalesce(r.report_pending_minutes,0) report_pending_minutes,
      coalesce(r.awaiting_report_count,0) awaiting_report_count,
      coalesce(k.correction_pending_count,0) correction_pending_count,
      coalesce(k.correction_applied_count,0) correction_applied_count,
      coalesce(k.correction_unapplied_count,0) correction_unapplied_count,
      coalesce(k.correction_conflict_count,0) correction_conflict_count,o.mode
    FROM staff s CROSS JOIN period p
    LEFT JOIN clock c ON c.user_id=s.user_id LEFT JOIN requests r ON r.user_id=s.user_id
    LEFT JOIN correction k ON k.user_id=s.user_id
    LEFT JOIN overtime_modes o ON o.org_id=p.org_id AND o.user_id=s.user_id AND o.month=p.month
    ORDER BY s.department,s.name,s.user_id`,org,user.id,m.role,month,month,month);
  // Scope deliberately excludes other employees even for approvers/finance.
  return rows.map(r=>({...r, review_required:!!(
    r.open_days||r.invalid_days||r.leave_pending_count||r.leave_cancel_pending_count||r.overtime_pending_count||
    r.report_pending_count||r.awaiting_report_count||r.correction_pending_count||
    r.correction_unapplied_count||(r.report_approved_count&&!['pay','time_off'].includes(r.mode))
  )}));
}

export async function hrAdvancedAction(b,{q,one,all,db,org,m,user,now,uuid,fail,required,result,validateApprovers,settings,attach}) {
  const ctx={q,one,all,db,org,m,user,now,uuid,fail,required,result,validateApprovers};
  const closureResult=await hrCloseAction(b,ctx);if(closureResult)return closureResult;
  const uid=user.id;
  const check=(ok,msg,status=400)=>{if(!ok)fail(status,msg)};
  const admin=()=>check(m.role==='admin','관리자 권한이 필요합니다.',403);
  if(b.action==='hr_month_summary'){
    const month=required(b.month,7,'조회 월');
    check(/^(20\d{2}|2100)-(0[1-9]|1[012])$/.test(month),'2000~2100년의 올바른 조회 월을 선택해 주세요.');
    return result({month,generated_at:now(),rows:await monthlySummary({all,org,m,user,month}),closure:await hrClosure(ctx,month)});
  }
  const int=(v,max)=>{check(/^\d+$/.test(String(v)) && ['string','number'].includes(typeof v)
    && Number(v)<=max,'숫자 범위를 확인해 주세요.');return Number(v)};
  const audit=(label,id,detail='')=>q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
    SELECT ?,?,?,?,?,?,? WHERE changes()=1`,uuid(),org,uid,id,label,detail,now());
  async function write(stmts,msg,id) {
    const [first]=await db.batch(id?[...stmts,...attach(id)]:stmts);
    check(first.meta.changes>0,msg,409);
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
        SELECT ?,?,?,?,1 WHERE ${member} AND ?>=${usedLeave}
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
        AND x.work_date<>c.work_date AND x.check_in<c.new_out AND (x.check_out IS NULL AND x.work_date>c.work_date OR x.check_out>c.new_in))
      ON CONFLICT(org_id,user_id,work_date) DO UPDATE SET check_in=excluded.check_in,check_out=excluded.check_out`,org,id);
    return write([apply,q(`UPDATE attendance_corrections SET applied_at=?,applied_by=?
      WHERE org_id=? AND doc_id=? AND changes()=1`,now(),uid,org,id),audit('근태 정정 반영',id)],
      '결재 상태와 반영 여부를 확인해 주세요. 원본이 변경되었거나 다른 출퇴근 기록과 겹치면 새로 상신해 주세요.');
  }
  const leave=b.action==='hr_submit'&&b.type==='leave',many=b.action==='leave_days'||leave&&b.endDate!==undefined;
  if(!leave&&!many&&b.action!=='hr_correction')return null;
  const kind=leave||many?b.leaveType?settings.leaveTypes.find(x=>x.id===b.leaveType):null:null;
  check(!b.leaveType||kind,'휴가 종류가 바뀌었습니다. 새로고침한 뒤 다시 골라 주세요.');
  const kindDay=kind&&ownDayMinutes(settings,uid),kindName=kind?.name;
  // 쓸 수 있는지는 쓰는 문장 안에서 다시 확인한다. 연차는 부여량, 다른 휴가는 기관이 정한 1년 한도를 본다. used: 연도 → 분
  const allowance=used=>{
    if(!kind){const [[y,min]]=used;return [`EXISTS(SELECT 1 FROM leave_allocations l WHERE l.org_id=? AND l.user_id=? AND l.year=? AND l.minutes>=?+${usedLeave})`,[org,uid,y,min,org,uid,y]]}
    if(!kind.limitDays)return ['1=1',[]];
    return [[...used].map(()=>`?+${usedKind}<=?`).join(' AND '),[...used].flatMap(([y,min])=>[min,kindDay,org,uid,kind.id,kindName,y,kind.limitDays*kindDay])];
  };
  const kindRow=id=>kind?[q('INSERT INTO leave_details(org_id,doc_id,type_id,name,pay) SELECT ?,?,?,?,? WHERE changes()=1',org,id,kind.id,kindName,kind.pay)]:[];
  const short=kind?(kind.limitDays?kindName+' 한도(1년 '+kind.limitDays+'일)를 넘거나 ':'')+'신청 시간이 다른 신청과 겹칩니다. 지난 신청과 결재선을 확인해 주세요.':'남은 연차가 모자라거나, 같은 시간에 낸 다른 신청이 있습니다. 근태 화면의 연차 잔액과 지난 신청을 확인해 주세요.';
  const granted=async year=>{if(!kind&&!await one('SELECT 1 x FROM leave_allocations WHERE org_id=? AND user_id=? AND year=?',org,uid,year))fail(409,'아직 '+year+'년 연차가 등록되지 않았습니다. 기관 관리자에게 연차를 넣어 달라고 하세요.')};
  const day=required(b.workDate,10,'일자'),year=Number(day.slice(0,4));
  const midnight=Date.parse(day+'T00:00:00Z');
  check(/^\d{4}-\d\d-\d\d$/.test(day)&&year>=2000&&year<=2100&&Number.isFinite(midnight)
    &&new Date(midnight).toISOString().startsWith(day),'일자를 확인해 주세요.');
  if(many){
    // 여러 날 휴가: 쉬는 날을 빼고 날마다 일하기로 한 시간만큼 한 문서로 신청한다.
    const last=required(b.endDate,10,'끝나는 날');
    check(/^\d{4}-\d\d-\d\d$/.test(last)&&addDays(last,0)===last&&last>=day&&addDays(day,kind?120:60)>=last,'끝나는 날은 시작일부터 '+(kind?120:60)+'일 안으로 넣어 주세요.');
    const roster=settings.shiftWorkers.includes(uid)?await rosterRows(all,org,day.slice(0,8)+'01',last.slice(0,8)+'31',uid):[];
    const rostered=new Set(roster.map(x=>x.work_date.slice(0,7))),planOf=planFor(settings,uid,new Map(roster.map(x=>[x.work_date,x.shift_id]))),days=[];
    // 출산휴가처럼 긴 휴가는 근무표를 아직 짜지 않은 달까지 간다. 한 달 내내 근무가 없으면 짜지 않은 것으로 보고 기관 근무일로 센다.
    const usual=planFor({...settings,shiftWorkers:[]},uid,new Map()),guess=d=>kind&&settings.shiftWorkers.includes(uid)&&!rostered.has(d.slice(0,7));
    for(let d=day;d<=last;d=addDays(d,1)){const w=(guess(d)?usual:planOf)(d);if(w)days.push({date:d,start:d+'T'+w.start,end:(w.end<=w.start?addDays(d,1):d)+'T'+w.end,br:w.breakMinutes,minutes:workMinutes(w)})}
    check(days.length,settings.shiftWorkers.includes(uid)?'그 기간의 근무표에 근무가 없습니다. 근무표를 먼저 확인해 주세요.':'그 기간은 모두 쉬는 날입니다. 날짜를 확인해 주세요.');
    const basis=settings.leaveRule.basis,hire=basis==='hire'?(await one('SELECT hire_date FROM member_hires WHERE org_id=? AND user_id=?',org,uid))?.hire_date:null;
    const leaveYear=leaveYearOf(days[0].date,hire,basis),next=days.find(x=>leaveYearOf(x.date,hire,basis)!==leaveYear);
    check(kind||!next,next?.date+'부터는 다음 연차를 씁니다. 그 전날까지와 나눠서 신청해 주세요.');
    const minutes=days.reduce((n,x)=>n+x.minutes,0);
    if(b.action==='leave_days')return result({days:days.map(x=>x.date),minutes,...(days.some(x=>guess(x.date))?{guessed:true}:{})});
    await granted(leaveYear);
    const reason=required(b.reason,2000,'사유'),picked=await validateApprovers(b.approvers),chain=JSON.stringify(picked),own=ownFinalGuard(picked,org,uid),id=uuid();
    const word=x=>Number(x.date.slice(5,7))+'월 '+Number(x.date.slice(8))+'일',words=days.length>14?word(days[0])+'부터 '+word(days.at(-1))+'까지':days.map(word).join(', '),time=now();
    const used=new Map();for(const x of days){const y=leaveYearOf(x.date,hire,basis);used.set(y,(used.get(y)||0)+(kind?Math.min(x.minutes,kindDay):x.minutes))}
    const [may,mayArgs]=allowance(used);
    const body=`${kindName??'연차'} 신청 (한국 시간)\n${days[0].start} ~ ${days.at(-1).end}\n휴게 ${days.reduce((n,x)=>n+x.br,0)}분 / ${kindName??leaveYear+'년 연차'} ${minutes}분\n쉬는 근무일 ${days.length}일: ${words}\n${reason}`;
    return write([q(`INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
      SELECT ?,?,?,?,'휴가 신청',?,'pending',?,0,1,?,? WHERE (${approvalChainGuard})
      AND ${may}
      AND NOT EXISTS(SELECT 1 FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id JOIN json_each(?) x
        ON h.start<json_extract(x.value,'$.end') AND h.end>json_extract(x.value,'$.start')
        WHERE h.org_id=? AND h.user_id=? AND h.type IN ('overtime','leave','report') AND d.status IN ('approved','pending') AND ${notCancelled('h')})${own.sql}`,
      id,org,uid,'휴가 신청 '+days[0].date+(days.length>1?' ~ '+days.at(-1).date:''),body,chain,time,time,chain,org,...mayArgs,JSON.stringify(days),org,uid,...own.args),
    ...days.map(x=>q(`INSERT INTO hr_requests(id,org_id,user_id,doc_id,type,work_date,start,end,break_minutes,minutes,parent_id)
      SELECT ?,?,?,?,'leave',?,?,?,?,?,NULL WHERE changes()=1`,uuid(),org,uid,id,x.date,x.start,x.end,x.br,x.minutes)),...kindRow(id),audit('휴가 신청',id)],short,id);
  }
  const time=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  check(time(b.start)&&time(b.end)&&b.start!==b.end,'시작·종료 시각을 확인해 주세요.');
  const next=b.end<b.start;
  const start=day+'T'+b.start,end=(next?new Date(midnight+86400000).toISOString().slice(0,10):day)+'T'+b.end;
  const from=new Date(start+'+09:00'),to=new Date(end+'+09:00');
  const reason=required(b.reason,2000,'사유');
  const picked=await validateApprovers(b.approvers),chain=JSON.stringify(picked),own=ownFinalGuard(picked,org,uid),id=uuid();
  const doc=(kind,body,guard,...args)=>q(`INSERT INTO documents
    (id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
    SELECT ?,?,?,?,?,?,'pending',?,0,1,?,? WHERE (${approvalChainGuard}) AND ${guard}${own.sql}`,
    id,org,uid,kind+' '+day,kind,body,chain,now(),now(),chain,org,...args,...own.args);
  if(leave){
    const br=int(b.breakMinutes,1439),minutes=(to-from)/60000-br,basis=settings?.leaveRule.basis;
    const hire=basis==='hire'?(await one('SELECT hire_date FROM member_hires WHERE org_id=? AND user_id=?',org,uid))?.hire_date:null;
    const leaveYear=leaveYearOf(day,hire,basis);
    check(minutes>0,'휴게시간을 확인해 주세요.');await granted(leaveYear);
    const [may,mayArgs]=allowance(new Map([[leaveYear,kind?Math.min(minutes,kindDay):minutes]]));
    const body=`${kindName??'연차'} 신청 (한국 시간)\n${start} ~ ${end}\n휴게 ${br}분 / ${kindName??leaveYear+'년 연차'} ${minutes}분\n${reason}`;
    const request=doc('휴가 신청',body,`${may}
      AND NOT EXISTS(SELECT 1 FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id
        WHERE h.org_id=? AND h.user_id=? AND h.type IN ('overtime','leave','report')
        AND d.status IN ('approved','pending') AND ${notCancelled('h')} AND h.start<? AND h.end>?)`,
      ...mayArgs,org,uid,end,start);
    return write([request,q(`INSERT INTO hr_requests
      (id,org_id,user_id,doc_id,type,work_date,start,end,break_minutes,minutes,parent_id)
      SELECT ?,?,?,?,'leave',?,?,?,?,?,NULL WHERE changes()=1`,
      uuid(),org,uid,id,day,start,end,br,minutes),...kindRow(id),audit('휴가 신청',id)],short,id);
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
