import {approvalChainGuard,ownFinalGuard} from "./admin-settings.mjs";
import {weekForecast} from "./work-week.mjs";
import {liveCancel,notCancelled} from "./leave-types.mjs";
// Institution-scoped ERP / HR services. All callers have verified membership.
export async function moduleData({all,org,m,user}){
 const [projects,budgets,metrics,expenses,changes,hr,attendance]=await Promise.all([
 all("SELECT * FROM projects WHERE org_id=? ORDER BY year DESC,code",org),
 all("SELECT b.*,COALESCE((SELECT SUM(e.amount) FROM expenses e JOIN documents d ON d.id=e.doc_id AND d.org_id=e.org_id WHERE e.org_id=b.org_id AND e.line_id=b.id AND e.paid_at IS NULL AND d.status IN ('pending','approved')),0) reserved,COALESCE((SELECT SUM(e.amount) FROM expenses e WHERE e.org_id=b.org_id AND e.line_id=b.id AND e.paid_at IS NOT NULL),0) spent FROM budget_lines b WHERE b.org_id=?",org),
 all("SELECT * FROM metrics WHERE org_id=?",org),
 all("SELECT e.*,d.title,d.status,d.author_id FROM expenses e JOIN documents d ON d.id=e.doc_id AND d.org_id=e.org_id WHERE e.org_id=? AND (d.author_id=? OR ? IN ('admin','finance','manager') OR EXISTS(SELECT 1 FROM json_each(d.approvers) WHERE value=?)) ORDER BY e.expense_date DESC",org,user.id,m.role,user.id),
 all("SELECT * FROM budget_changes WHERE org_id=? AND ? IN ('admin','finance') ORDER BY created_at DESC LIMIT 100",org,m.role),
 all("SELECT h.*,d.status,d.title,ld.type_id leave_type,ld.name leave_name,ld.pay leave_pay,"+liveCancel("h","lc.doc_id")+" cancel_doc,"+liveCancel("h","lcd.status")+" cancel_status FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id LEFT JOIN leave_details ld ON ld.org_id=h.org_id AND ld.doc_id=h.doc_id WHERE h.org_id=? AND (h.user_id=? OR ?='admin' OR EXISTS(SELECT 1 FROM json_each(d.approvers) WHERE value=?)) ORDER BY h.work_date DESC",org,user.id,m.role,user.id),
 // 지난달부터의 기록과 퇴근이 빠진 기록만 보낸다. 더 오래된 달은 attendance_month로 읽는다.
 all("SELECT * FROM attendance WHERE org_id=? AND (user_id=? OR ?='admin') AND (work_date>=? OR check_out IS NULL) ORDER BY work_date DESC,user_id",org,user.id,m.role,new Date(Date.parse(new Date(Date.now()+32400000).toISOString().slice(0,7)+'-01')-86400000).toISOString().slice(0,7)+'-01')
 ]);
 return {projects,budgets,metrics:metrics.map(x=>({...x,plan:JSON.parse(x.plan),actual:JSON.parse(x.actual)})),expenses,changes,hr,attendance};
}
export async function moduleAction(b,{q,one,all,db,org,m,user,now,uuid,log,fail,required,result,validateApprovers,settings,attach}){
 const finance=['admin','finance'].includes(m.role), manager=['admin','manager'].includes(m.role);
 const check=(cond,msg,status=400)=>{if(!cond)fail(status,msg)};
 const num=(v,min,max,label)=>{check((typeof v==='number'||typeof v==='string'&&v.trim()!=='')&&Number.isSafeInteger(Number(v))&&Number(v)>=min&&Number(v)<=max,label+' 값을 확인해 주세요.');return Number(v)};
 const str=(v,n,label)=>required(v,n,label);
 const day=v=>{check(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v),'날짜를 입력해 주세요.');const d=new Date(v+'T00:00:00Z');check(!isNaN(+d)&&d.toISOString().slice(0,10)===v,'올바른 날짜를 입력해 주세요.');return v};
 const koreaDay=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
 const project=async id=>{const p=await one("SELECT * FROM projects WHERE org_id=? AND id=?",org,str(id,80,'사업'));check(p,'사업을 찾을 수 없습니다.',404);return p};
 const line=async id=>{const l=await one("SELECT b.*,p.year,p.name project_name FROM budget_lines b JOIN projects p ON p.id=b.project_id AND p.org_id=b.org_id WHERE b.org_id=? AND b.id=?",org,str(id,80,'예산 항목'));check(l,'예산 항목을 찾을 수 없습니다.',404);return l};
 const docInsert=(id,title,kind,body,chain,where='',args=[],own=ownFinalGuard(chain,org,user.id))=>q("INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at) SELECT ?,?,?,?,?,?,'pending',?,0,1,?,? "+where+(where?" AND ":" WHERE ")+"("+approvalChainGuard+")"+own.sql,id,org,user.id,title,kind,body,JSON.stringify(chain),now(),now(),...args,JSON.stringify(chain),org,...own.args);
 const conditionalLog=(action,d=null,detail='')=>q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1",uuid(),org,user.id,d,action,detail,now());
 const activeBudget="COALESCE((SELECT SUM(e.amount) FROM expenses e JOIN documents d ON d.id=e.doc_id AND d.org_id=e.org_id WHERE e.line_id=b.id AND e.org_id=b.org_id AND (e.paid_at IS NOT NULL OR d.status IN ('pending','approved'))),0)";
 const changed=(r,msg)=>{check(r[0].meta.changes>0,msg,409)};
 if(b.action==='project_create'){
  check(manager||finance,'사업 등록 권한이 없습니다.',403);
  const year=num(b.year,2000,2100,'회계연도'),code=str(b.code,40,'사업 코드'),name=str(b.name,100,'사업명'),owner=str(b.owner,100,'담당자');
  check(await one("SELECT 1 FROM members WHERE org_id=? AND user_id=?",org,owner),'기관 직원을 선택해 주세요.');
  check(!await one("SELECT 1 FROM projects WHERE org_id=? AND year=? AND code=?",org,year,code),'같은 연도의 사업 코드가 있습니다.',409);
  const id=uuid();await db.batch([q("INSERT INTO projects VALUES(?,?,?,?,?,?)",id,org,year,code,name,owner),log(org,'사업 등록',null,code)]);return result({id},201)
 }
 if(b.action==='budget_create'){
  check(finance,'회계 담당 또는 관리자만 편성할 수 있습니다.',403);const p=await project(b.projectId);
  const account=str(b.account,100,'예산 과목'),fund=str(b.fund,80,'재원'),amount=num(b.amount,0,1000000000000,'본예산'),id=uuid();
  check(!await one("SELECT 1 FROM budget_lines WHERE org_id=? AND project_id=? AND account=? AND fund=?",org,p.id,account,fund),'같은 사업·과목·재원이 이미 존재합니다.',409);
  await db.batch([q("INSERT INTO budget_lines VALUES(?,?,?,?,?,?,?,1)",id,org,p.id,account,fund,amount,amount),log(org,'본예산 편성',null,p.code+' / '+account)]);return result({id},201)
 }
 if(b.action==='budget_import'){
  check(finance,'회계 담당 또는 관리자만 예산을 이관할 수 있습니다.',403);
  const year=num(b.year,2000,2100,'회계연도');
  check(Array.isArray(b.rows)&&b.rows.length>=1&&b.rows.length<=50,'1~50행씩 가져오세요.');
  const items=[],seen=new Set();
  for(let i=0;i<b.rows.length;i++){try{
   const row=b.rows[i],code=str(row.code,40,'사업 코드'),account=str(row.account,100,'과목'),fund=str(row.fund,80,'재원'),amount=num(row.amount,0,1000000000000,'본예산');
   const p=await one("SELECT id FROM projects WHERE org_id=? AND year=? AND code=?",org,year,code);check(p,'사업 코드를 먼저 등록해 주세요.');
   const key=JSON.stringify([p.id,account,fund]);check(!seen.has(key),'업로드에 중복 행이 있습니다.');seen.add(key);
   check(!await one("SELECT 1 FROM budget_lines WHERE org_id=? AND project_id=? AND account=? AND fund=?",org,p.id,account,fund),'기존 예산 항목과 중복됩니다.');
   items.push(q("INSERT INTO budget_lines VALUES(?,?,?,?,?,?,?,1)",uuid(),org,p.id,account,fund,amount,amount));
  }catch(e){fail(e.status||400,(i+2)+'행: '+(e.status?e.message:'입력값을 확인해 주세요.'))}}
  await db.batch([...items,log(org,'예산 일괄 이관',null,items.length+'건')]);return result({ok:true,count:items.length});
 }
 if(b.action==='budget_change'){
  check(finance,'예산 변경 권한이 없습니다.',403);const l=await line(b.lineId),delta=num(b.delta,-1000000000000,1000000000000,'증감액'),reason=str(b.reason,500,'변경 사유');
  check(delta!==0,'증감액은 0일 수 없습니다.');const version=num(b.version,1,1000000000,'버전');
  const r=await db.batch([q("UPDATE budget_lines AS b SET current=current+?,version=version+1 WHERE id=? AND org_id=? AND version=? AND current+? >= "+activeBudget+" AND current+? BETWEEN 0 AND 1000000000000",delta,l.id,org,version,delta,delta),q("INSERT INTO budget_changes SELECT ?,?,?,?,?,?,? WHERE changes()=1",uuid(),org,l.id,delta,reason,user.id,now()),conditionalLog('예산 변경',null,reason)]);
  changed(r,'예산 잔액 또는 변경 버전을 확인해 주세요.');return result({ok:true})
 }
 if(b.action==='expense_submit'){
  const l=await line(b.lineId),amount=num(b.amount,1,1000000000000,'금액'),d=day(b.expenseDate),title=str(b.title,150,'제목'),reason=str(b.reason,2000,'지출 목적');
  check(Number(d.slice(0,4))===l.year,'회계연도와 지출 예정일이 일치해야 합니다.');
  const chain=await validateApprovers(b.approvers),id=uuid(),eid=uuid();
  const body=[l.project_name,l.account,'재원: '+l.fund,'예정일: '+d,'금액: '+amount.toLocaleString('ko-KR')+'원',reason].join('\n');
  const r=await db.batch([docInsert(id,title,'지출 품의',body,chain,"WHERE EXISTS(SELECT 1 FROM budget_lines b WHERE b.org_id=? AND b.id=? AND b.current-"+activeBudget+">=?)",[org,l.id,amount]),q("INSERT INTO expenses SELECT ?,?,?,?,?,?,NULL,NULL WHERE EXISTS(SELECT 1 FROM documents WHERE org_id=? AND id=?)",eid,org,l.id,id,amount,d,org,id),conditionalLog('지출 품의 상신',id),...attach(id)]);
  changed(r,'가용 예산이 부족하거나 다른 지출이 먼저 등록되었습니다.');return result({id},201)
 }
 const months=(x,label)=>{check(Array.isArray(x)&&x.length===12,label+'은 12개월 값을 입력해 주세요.');return x.map(v=>num(v,0,1000000000,label))};
 if(b.action==='metric_create'){
  const p=await project(b.projectId);check(manager||p.owner_id===user.id,'사업 담당자 또는 관리자만 등록할 수 있습니다.',403);
  const n=str(b.name,100,'지표명'),unit=str(b.unit,30,'단위'),plan=months(b.plan,'월 목표'),id=uuid();
  check(!await one("SELECT 1 FROM metrics WHERE org_id=? AND project_id=? AND name=?",org,p.id,n),'같은 지표가 이미 있습니다.',409);
  await db.batch([q("INSERT INTO metrics VALUES(?,?,?,?,?,?,?,1)",id,org,p.id,n,unit,JSON.stringify(plan),JSON.stringify(Array(12).fill(0))),log(org,'성과지표 등록',null,n)]);return result({id},201)
 }
 if(b.action==='metric_save'){
  const x=await one("SELECT * FROM metrics WHERE org_id=? AND id=?",org,str(b.id,80,'지표'));check(x,'지표를 찾을 수 없습니다.',404);
  const p=await project(x.project_id);check(manager||p.owner_id===user.id,'사업 담당자 또는 관리자만 수정할 수 있습니다.',403);
  const plan=months(b.plan,'월 목표'),actual=months(b.actual,'월 실적'),ver=num(b.version,1,1000000000,'버전');
  const r=await db.batch([q("UPDATE metrics SET plan=?,actual=?,version=version+1 WHERE org_id=? AND id=? AND version=?",JSON.stringify(plan),JSON.stringify(actual),org,x.id,ver),conditionalLog('월별 성과 저장',null,x.name)]);
  changed(r,'다른 직원이 수정했습니다. 새로고침 후 다시 입력해 주세요.');return result({ok:true})
 }
 if(b.action==='attendance_month'){
  const month=str(b.month,7,'조회 월');check(/^20\d{2}-(0[1-9]|1[0-2])$/.test(month),'조회 월을 확인해 주세요.');
  return result({month,rows:await all("SELECT * FROM attendance WHERE org_id=? AND (user_id=? OR ?='admin') AND substr(work_date,1,7)=? ORDER BY work_date DESC,user_id",org,user.id,m.role,month)});
 }
 if(b.action==='attendance_in'){
  // leaveOpen: 전날 퇴근을 잊었으면 그 기록은 비워 둔 채 오늘 출근을 남기고, 전날 것은 정정으로 고친다.
  const d=koreaDay();const r=await db.batch([q("INSERT OR IGNORE INTO attendance SELECT ?,?,?,?,NULL WHERE ?=1 OR NOT EXISTS(SELECT 1 FROM attendance WHERE org_id=? AND user_id=? AND check_out IS NULL)",org,user.id,d,now(),b.leaveOpen===true?1:0,org,user.id),conditionalLog('출근 기록')]);changed(r,'이미 출근했거나 미퇴근 기록이 있습니다.');return result({ok:true})
 }
 if(b.action==='attendance_out'){
  const r=await db.batch([q("UPDATE attendance SET check_out=? WHERE org_id=? AND user_id=? AND check_out IS NULL AND work_date=(SELECT max(work_date) FROM attendance WHERE org_id=? AND user_id=?)",now(),org,user.id,org,user.id),conditionalLog('퇴근 기록')]);changed(r,'미퇴근 기록이 없습니다.');return result({ok:true})
 }
 if(b.action==='hr_submit'){
  const type=b.type;check(['overtime','report'].includes(type),'신청 유형을 선택해 주세요.');
  const d=day(b.workDate),time=v=>{check(typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v),'시간을 확인해 주세요.');return v};
  const st=time(b.start),en=time(b.end),start=d+'T'+st;let end=d+'T'+en;
  if(en<st){const next=new Date(d+'T00:00:00Z');next.setUTCDate(next.getUTCDate()+1);end=next.toISOString().slice(0,10)+'T'+en}
  const total=(Date.parse(end+'+09:00')-Date.parse(start+'+09:00'))/60000,br=num(b.breakMinutes,0,1439,'휴게 시간'),minutes=total-br;check(minutes>0&&total<=1440,'종료 시간과 휴게 시간을 확인해 주세요.');
  const note=str(b.reason,2000,type==='report'?'수행 내용':'신청 사유');let parent=null;
  if(type==='report'){
   parent=await one("SELECT h.*,d.status FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id WHERE h.org_id=? AND h.id=? AND h.user_id=? AND h.type='overtime' AND d.status='approved'",org,str(b.parentId,80,'신청'),user.id);
   check(parent,'본인의 승인된 초과근무 신청을 선택해 주세요.');
   check(d===parent.work_date,'신청 근무일과 결과보고 근무일이 다릅니다.');
   check(Date.parse(end+'+09:00')<=Date.now(),'아직 끝나지 않은 근무입니다. 일을 마친 뒤 실제 시간을 적어 주세요.');
  }else check(d>=new Date(Date.now()+9*3600000-31*86400000).toISOString().slice(0,10),'31일이 지난 초과근무는 올릴 수 없습니다. 관리자와 상의해 주세요.');
  const chain=await validateApprovers(b.approvers),id=uuid(),hid=uuid(),kind={overtime:'초과근무 신청',report:'초과근무 결과보고'}[type];
  // 결재자가 한도를 보고 판단하도록 그 주 예상 근무를 신청서에 적는다. 넘더라도 막지는 않는다.
  const week=type==='overtime'?await weekForecast({all,org,userId:user.id,day:d,settings,extra:{id:hid,user_id:user.id,type,start,end,minutes}}):null;
  // 급해서 먼저 일하고 나중에 올린 신청은 결재자가 알 수 있게 적는다.
  const after=type==='overtime'&&Date.parse(end+'+09:00')<=Date.now()?'근무를 마친 뒤에 올린 신청입니다.':'';
  const body=[kind,d,st+' ~ '+en+(end.slice(0,10)!==d?' (다음 날)':''),'휴게 '+br+'분 / '+minutes+'분',parent?'신청 '+parent.minutes+'분 / 차이 '+(minutes-parent.minutes)+'분':'',week===null?'':'그 주 예상 근무 '+week+'분'+(settings.workLimit.hours===52?'':' / 기준 '+settings.workLimit.hours+'시간'),after,note].filter(Boolean).join('\n');
  // Atomic duplicate / overlap protection, scoped to the employee and institution.
  const where=type==='report'?"WHERE NOT EXISTS(SELECT 1 FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id WHERE h.org_id=? AND (h.parent_id=? OR (h.user_id=? AND h.type='report' AND h.start<? AND h.end>?)) AND d.status IN ('pending','approved'))":"WHERE NOT EXISTS(SELECT 1 FROM hr_requests h JOIN documents d ON d.id=h.doc_id AND d.org_id=h.org_id WHERE h.org_id=? AND h.user_id=? AND h.type IN ('overtime','leave') AND d.status IN ('pending','approved') AND "+notCancelled('h')+" AND h.start<? AND h.end>?)";
  const args=type==='report'?[org,parent.id,user.id,end,start]:[org,user.id,end,start];
  const r=await db.batch([docInsert(id,kind+' '+d,kind,body,chain,where,args),q("INSERT INTO hr_requests SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM documents WHERE org_id=? AND id=?)",hid,org,user.id,id,type,d,start,end,br,minutes,parent?.id??null,org,id),conditionalLog(kind,id),...attach(id)]);
  changed(r,'중복되거나 겹치는 신청·결과보고가 있습니다.');return result({id},201)
 }
 return null;
}
