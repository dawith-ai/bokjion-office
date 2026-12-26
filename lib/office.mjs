import {accountingData,accountingAction} from "./accounting.mjs";
import {hrAdvancedData,hrAdvancedAction} from "./hr-advanced.mjs";
import {adminSettingsData,adminSettingsAction,approvalChainGuard,ownFinalGuard} from "./admin-settings.mjs";
import {backupAction} from "./backup.mjs";
import {documentDraftData,documentDraftAction} from "./document-drafts.mjs";
import {processAttachment,stagedFiles} from "./document-attachments.mjs";
import {visibleDocuments,registryAction,registryCounts} from "./document-registry.mjs";
import {generalDocumentKinds} from "./document-kinds.mjs";
import {operationsData,operationsAction} from "./operations.mjs";
import {moduleData,moduleAction} from "./modules.mjs";
import {migrationAction} from "./import-migration.mjs";
import {documentShareAction,documentShareData} from "./document-shares.mjs";
import {memberLifecycleAction} from "./member-lifecycle.mjs";
import {auditChainAction,sealAudit} from "./audit-chain.mjs";
import {loadOrgSettings,orgSettingsData,orgSettingsAction,blockedByModules,mayApproveOwn} from "./org-settings.mjs";
import {orgPresetAction} from "./org-presets.mjs";
import {onboardingData,onboardingAction} from "./onboarding.mjs";
import {actingDeputy,hasFinalRight,delegationAction,delegationData} from "./delegations.mjs";
import {leavePlanAction,leavePlanData} from "./leave-plan.mjs";
import {leaveCancelAction} from "./leave-types.mjs";
import {rosterAction} from "./work-roster.mjs";
import {ledgerAction} from "./ledgers.mjs";
import {stampAction,stampData} from "./stamps.mjs";
import {noticeData} from "./notices.mjs";
import {certificateAction} from "./certificates.mjs";
import {leaveNoticeAction,leaveNoticeData} from "./leave-notices.mjs";
import {calendarAction} from "./calendar.mjs";
import {letterAction,letterData} from "./letters.mjs";
import {announcementAction,announcementData} from "./announcements.mjs";
import {treasuryAction,treasuryData} from "./treasury.mjs";
import {statutoryAction} from "./statutory.mjs";
import {cooperatorMarks,lineAction,lineData} from "./approval-lines.mjs";
import {payrollAction,payrollData} from "./payroll.mjs";
import {metricLinkAction,metricLinkData,applyMetricLinks} from "./metric-links.mjs";
const roles=["admin","manager","finance","staff"];
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
// 160자 이하 항목은 모두 한 줄이다. 줄바꿈을 받으면 결재 본문의 금액 줄을 흉내 낼 수 있다.
const required=(x,n,label)=>{if(typeof x!=="string"||!x.trim()||x.trim().length>n||n<=160&&/[\r\n]/.test(x.trim()))fail(400,label+"을(를) 확인해 주세요.");return x.trim()};
const result=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
// 저장이 끝난 요청마다 새 활동 기록에 확인값을 붙인다. 봉인 실패는 업무 처리를 막지 않으며 다음 요청에서 이어서 처리된다.
// singleOrg: 자체 설치 서버는 기관 하나만 쓴다. 이미 있는 기관은 여럿이어도 계속 열린다.
export async function processOffice(req,db,user,{singleOrg=false}={}){
 const scope={org:"",singleOrg},response=await handle(req,db,user,scope);
 if(req.method==="POST"&&response.ok&&scope.org){
  const q=(sql,...args)=>db.prepare(sql).bind(...args);
  await sealAudit({q,all:async(sql,...args)=>(await q(sql,...args).all()).results,db,org:scope.org,now:()=>new Date().toISOString()});
 }
 return response;
}
async function handle(req,db,user,scope){
 try {
 if(!user?.id||typeof user?.email!=="string"||!user.email.trim())fail(401,"로그인이 필요합니다.");
 const loginEmail=user.email.trim().toLowerCase();
 const q=(sql,...args)=>db.prepare(sql).bind(...args);
 const all=async(sql,...args)=>(await q(sql,...args).all()).results;
 const one=async(sql,...args)=>await q(sql,...args).first();
 const now=()=>new Date().toISOString();
 const uuid=()=>crypto.randomUUID();
 const url=new URL(req.url), org=url.searchParams.get("org")||"";
 const member=async(o)=>{const m=await one("SELECT * FROM members WHERE org_id=? AND user_id=?",o,user.id);if(!m)fail(403,"기관 접근 권한이 없습니다.");if(m.role==="retired")fail(403,"퇴직 처리된 계정입니다. 기관 관리자에게 문의하세요.");scope.org=o;return m};
 const log=(o,a,d=null,detail="")=>q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) VALUES(?,?,?,?,?,?,?)",uuid(),o,user.id,d,a,detail,now());
 if(url.searchParams.has("attachment")){await member(org);return await processAttachment(req,url,{q,one,all,db,org,user,fail,required,result,uuid,now})}
 if(req.method==="GET"){
  if(!org) return result({canCreateOrg:!scope.singleOrg||!await one("SELECT 1 FROM organizations LIMIT 1"),user,organizations:await all("SELECT o.id,o.name,m.role FROM organizations o JOIN members m ON o.id=m.org_id WHERE m.user_id=? AND m.role<>'retired' ORDER BY o.name",user.id),invitations:await all("SELECT i.org_id,o.name,i.role FROM invitations i JOIN organizations o ON o.id=i.org_id WHERE i.email=? AND NOT EXISTS(SELECT 1 FROM members m WHERE m.org_id=i.org_id AND m.user_id=?)",loginEmail,user.id)});
  const m=await member(org);
  if(url.searchParams.has("notices"))return result(await noticeData(url,{all,one,org,m,user,now,fail}));
  const docs=await visibleDocuments({all,org,m,user});
  const members=await all("SELECT user_id,name,role FROM members WHERE org_id=? ORDER BY name",org);
  return result({modules:{...await moduleData({all,org,m,user}),...await accountingData({all,org,m,user}),...await hrAdvancedData({all,one,org,m,user}),...await leavePlanData({all,one,org,m}),...await leaveNoticeData({all,one,org,m,user,now}),...await operationsData({all,org,m,user})},...await documentShareData({one,org,user}),...await stampData({one,org,user}),...await letterData({all,org,user,now}),...await announcementData({all,org,user}),...await treasuryData({all,org,m}),...await lineData({all,org,user}),...await payrollData({all,org,m,user}),...await metricLinkData({all,org,m,user}),delegations:await delegationData({all,org,m,user}),adminSettings:await adminSettingsData({all,org,m,user}),orgSettings:await orgSettingsData({one,all,org,m}),onboarding:await onboardingData({all,org,user}),user,organization:await one("SELECT id,name FROM organizations WHERE id=?",org),role:m.role,members,documents:docs,documentCounts:await registryCounts({one,org,m,user}),drafts:await documentDraftData({all,org,user}),audit:m.role==="admin"?await all("SELECT actor_id,document_id,action,detail,created_at FROM audit WHERE org_id=? ORDER BY created_at DESC LIMIT 100",org):[],invitations:m.role==="admin"?await all("SELECT i.email,i.role,i.created_at,d.name department_name FROM invitations i LEFT JOIN invitation_departments m ON m.org_id=i.org_id AND m.email=i.email LEFT JOIN departments d ON d.org_id=m.org_id AND d.id=m.department_id WHERE i.org_id=? ORDER BY i.created_at DESC",org):[]});
 }
 if(req.method!=="POST")fail(405,"지원하지 않는 요청입니다.");
 if(req.headers.get("origin")!==url.origin || !req.headers.get("content-type")?.startsWith("application/json"))fail(403,"요청 출처를 확인해 주세요.");
 const raw=await req.text();if(raw.length>180000)fail(413,"입력 내용이 너무 깁니다.");
 let b;try{b=JSON.parse(raw)}catch{fail(400,"요청 형식이 올바르지 않습니다.")};
 if(!b||typeof b!=="object")fail(400,"잘못된 요청입니다.");
 if(b.action==="create_org"){
  const name=required(b.name,80,"기관 이름"),id=uuid(),time=now();
  const free=scope.singleOrg?" WHERE NOT EXISTS(SELECT 1 FROM organizations)":" WHERE 1";
  const made=await db.batch([q("INSERT INTO organizations(id,name,created_at) SELECT ?,?,?"+free,id,name,time),
   q("INSERT INTO members(org_id,user_id,email,name,role) SELECT ?,?,?,?,'admin' WHERE changes()=1",id,user.id,loginEmail,user.name),
   q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,NULL,'기관 생성','',? WHERE changes()=1",uuid(),id,user.id,time)]);
  if(!made[0].meta.changes)fail(409,"이 서버에는 이미 기관이 있습니다. 기관 관리자에게 가입 링크를 요청하세요.");
  scope.org=id;
  return result({id},201);
 }
 if(b.action==="join"){
  const invite=await one("SELECT * FROM invitations WHERE org_id=? AND email=?",org,loginEmail);if(!invite)fail(403,"이 계정에 발급된 초대가 없습니다.");
  const changed=await db.batch([q("INSERT OR IGNORE INTO members(org_id,user_id,email,name,role) SELECT org_id,?,?,?,role FROM invitations WHERE org_id=? AND email=? AND NOT EXISTS(SELECT 1 FROM members WHERE org_id=? AND lower(email)=?)",user.id,loginEmail,user.name,org,loginEmail,org,loginEmail),q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,NULL,'기관 참여','',? WHERE changes()=1",uuid(),org,user.id,now()),q("DELETE FROM invitations WHERE org_id=? AND email=? AND changes()=1",org,loginEmail)]);
  if(!changed[0].meta.changes)fail(409,"이미 참여했거나 초대가 만료되었습니다.");
  scope.org=org;
  return result({ok:true});
 }
 const m=await member(org);
 const {settings}=await loadOrgSettings({one,all,org});
 // 본인은 기관이 전결을 허용한 기관장일 때, 결재선의 마지막 자리에만 넣을 수 있다.
 const validateApprovers=async chain=>{
  if(!Array.isArray(chain)||chain.length<1||chain.length>8||new Set(chain).size!==chain.length||chain.some((x,i)=>typeof x!=="string"||x===user.id&&!(i===chain.length-1&&mayApproveOwn(settings,user.id))))fail(400,"본인을 제외한 결재자를 순서대로 지정해 주세요.");
  for(const id of chain){const a=await one("SELECT role FROM members WHERE org_id=? AND user_id=?",org,id);if(!["admin","manager","finance"].includes(a?.role))fail(400,"기관의 승인 권한이 있는 직원만 결재자로 지정할 수 있습니다.")}
  return chain;
 };
 const ctx={q,one,all,db,org,m,user,now,uuid,log,fail,required,result,validateApprovers,settings};
 if(blockedByModules(settings,b))fail(403,"기관에서 쓰지 않는 메뉴입니다.");
 const files=await stagedFiles(b,ctx),marks=cooperatorMarks(b,ctx);
 ctx.attach=id=>[...files(id),...marks(id)];
 for(const service of [registryAction,documentDraftAction,accountingAction,leaveCancelAction,hrAdvancedAction,adminSettingsAction,backupAction,migrationAction,operationsAction,documentShareAction,delegationAction,leavePlanAction,rosterAction,ledgerAction,treasuryAction,statutoryAction,lineAction,payrollAction,stampAction,certificateAction,leaveNoticeAction,calendarAction,letterAction,announcementAction,memberLifecycleAction,auditChainAction,metricLinkAction,orgSettingsAction,orgPresetAction,onboardingAction,moduleAction]){const response=await service(b,ctx);if(response)return response}
 if(b.action==="invite"){
  if(m.role!=="admin")fail(403,"관리자만 직원을 초대할 수 있습니다.");
  const email=required(b.email,254,"이메일").toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!roles.includes(b.role)||b.role==="admin")fail(400,"이메일 또는 역할이 올바르지 않습니다.");
  if(await one("SELECT 1 FROM members WHERE org_id=? AND lower(email)=?",org,email))fail(409,"이미 소속된 직원입니다.");
  await db.batch([q("INSERT INTO invitations VALUES(?,?,?,?) ON CONFLICT(org_id,email) DO UPDATE SET role=excluded.role,created_at=excluded.created_at",org,email,b.role,now()),log(org,"직원 초대",null,email)]);
  return result({ok:true});
 }
 if(b.action==="revoke"){
  if(m.role!=="admin")fail(403,"관리자 권한이 필요합니다.");
  const email=required(b.email,254,"이메일").toLowerCase();
  await db.batch([q("DELETE FROM invitations WHERE org_id=? AND email=?",org,email),q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,NULL,'초대 취소',?,? WHERE changes()=1",uuid(),org,user.id,email,now())]);return result({ok:true});
 }
 if(b.action==="create_doc"){
  const title=required(b.title,150,"제목"),body=required(b.body,20000,"본문");
  if(!generalDocumentKinds.includes(b.kind))fail(400,"문서 종류를 선택해 주세요.");
  await validateApprovers(b.approvers);
  const id=uuid(),time=now(),encoded=JSON.stringify(b.approvers),own=ownFinalGuard(b.approvers,org,user.id);
  const written=await db.batch([q("INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at) SELECT ?,?,?,?,?,?,'pending',?,0,1,?,? WHERE ("+approvalChainGuard+")"+own.sql,id,org,user.id,title,b.kind,body,encoded,time,time,encoded,org,...own.args),q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,?,'문서 상신','',? WHERE changes()=1",uuid(),org,user.id,id,time),...ctx.attach(id)]);
  if(!written[0].meta.changes)fail(409,"결재자 권한이 변경되었습니다. 다시 선택해 주세요.");
  return result({id},201);
 }
 if(["approve","reject","withdraw"].includes(b.action)){
  const d=await one("SELECT * FROM documents WHERE org_id=? AND id=?",org,required(b.id,80,"문서 번호"));if(!d)fail(404,"문서를 찾을 수 없습니다.");
  const chain=JSON.parse(d.approvers);
  // 결재자가 자리를 비운 기간에 지정된 사람은 그 자리에서 대신 결재한다. 결재선은 그대로 두고 이력에 '대결'로 남긴다.
  const deputy=b.action!=="withdraw"&&chain[d.step]!==user.id&&!!await one(`SELECT 1 FROM documents d WHERE d.org_id=? AND d.id=? AND ${actingDeputy}`,org,d.id,user.id);
  const allowed=b.action==="withdraw"?d.author_id===user.id&&d.step===0:m.role!=="staff"&&(chain[d.step]===user.id||deputy);
  if(!allowed)fail(403,"현재 결재 단계의 처리 권한이 없습니다.");
  if(d.status!=="pending"||b.version!==d.version)fail(409,"문서 상태가 변경되었습니다. 새로고침해 주세요.");
  // 전결: 전결권이 있는 결재자가 자기 차례에 남은 결재를 생략하고 문서를 끝낸다. 결재선은 그대로 두고 이력에 '전결 승인'으로 남긴다.
  if(b.final!==undefined&&(b.final!==true||b.action!=="approve"))fail(400,"전결 요청을 확인해 주세요.");
  const final=b.final===true;
  if(final&&(deputy||!settings.finalApprovers.includes(user.id)))fail(403,"전결권이 없습니다. 기관 관리자에게 문의해 주세요.");
  if(final&&await one("SELECT 1 FROM document_cooperators WHERE org_id=? AND doc_id=? AND user_id=?",org,d.id,user.id))fail(400,"협조 자리에서는 전결할 수 없습니다.");
  if(final&&d.step>=chain.length-1)fail(400,"마지막 결재자는 승인으로 문서를 끝냅니다.");
  const step=final?chain.length:b.action==="approve"?d.step+1:d.step;
  const status=b.action==="reject"?"rejected":b.action==="withdraw"?"withdrawn":step===chain.length?"approved":"pending";
  const note=typeof b.note==="string"?b.note.trim().slice(0,1000):"";
  if(b.action==="reject"&&!note)fail(400,"반려 사유를 입력해 주세요.");
  const batch=await db.batch([
   q("UPDATE documents SET status=?,step=?,version=version+1,updated_at=? WHERE org_id=? AND id=? AND status='pending' AND version=? AND (?='withdraw' OR EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role IN ('admin','manager','finance')))"+(deputy?` AND EXISTS(SELECT 1 FROM documents d WHERE d.id=documents.id AND ${actingDeputy})`:"")+(final?` AND ${hasFinalRight("documents.org_id","?")}`:""),status,step,now(),org,d.id,d.version,b.action,org,user.id,...(deputy||final?[user.id]:[])),
   q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1",uuid(),org,user.id,d.id,{approve:final?"전결 승인":deputy?"대결 승인":"결재 승인",reject:deputy?"대결 반려":"결재 반려",withdraw:"상신 회수"}[b.action],note,now())
  ]);
  if(!batch[0].meta.changes)fail(409,"다른 요청이 먼저 처리되었습니다.");
  if(status==="approved")await applyMetricLinks(ctx,d.id);
  return result({ok:true,status});
 }
 fail(400,"지원하지 않는 기능입니다.");
 }catch(e){if(String(e?.message).includes("HR_MONTH_CLOSED"))return result({error:"마감된 근태 월입니다. 기관 관리자에게 재개를 요청해 주세요."},409);if(String(e?.message).includes("ACC_MONTH_CLOSED"))return result({error:"마감한 회계 월입니다. 고치려면 기관 관리자가 그 달을 다시 열어야 합니다."},409);if(String(e?.message).includes("PAY_MONTH_CONFIRMED"))return result({error:"확정한 급여입니다. 고치려면 기관 관리자가 다시 열어야 합니다."},409);if(!e.status)console.error("office operation failed",e?.name);return result({error:e.status?e.message:"처리 중 오류가 발생했습니다. 다시 시도해 주세요."},e.status||500)}
}
