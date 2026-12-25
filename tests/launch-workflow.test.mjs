import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openDatabase} from '../selfhost/database.mjs';
import {createAccount} from '../selfhost/auth.mjs';
import {startServer} from '../selfhost/server.mjs';
import {createRecoveryBackup,restoreRecoveryBackup} from '../selfhost/recovery.mjs';

// Actual independent cookie sessions on a real listening HTTP server with disk DB.
test('launch workflow: four roles, approval, accounting, HR, performance, archive and recovery',async()=>{
 const root=await mkdtemp(join(tmpdir(),'bokjion-launch-')),path=join(root,'main.sqlite'),backup=join(root,'backup.sqlite'),restored=join(root,'restored.sqlite');
 const password='Only-for-isolated-test-password';
 let server,url;
 const roles=['admin','finance','manager','staff'],sessions={},users={};
 const originalNow=Date.now;
 async function launch(p){const instance=await startServer({path:p,port:0});server=instance.server;url=instance.url}
 async function stop(){await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));server=null}
 const login=async role=>{const r=await fetch(url+'/auth/login',{method:'POST',headers:{origin:url},body:new URLSearchParams({email:role+'@example.invalid',password}),redirect:'manual'});assert.equal(r.status,303);sessions[role]=r.headers.get('set-cookie').split(';')[0]};
 const api=async(role,org,body,expected=200)=>{const r=await fetch(url+'/api/office'+(org?'?org='+org:''),{method:body?'POST':'GET',headers:{cookie:sessions[role],...(body?{origin:url,'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});const d=await r.json();assert.equal(r.status,expected,JSON.stringify({role,body,d}));return d};
 const approve=(role,org,id)=>api(role,org,{action:'approve',id,version:1});
 try{
  const db=openDatabase(path);try{for(const role of roles)await createAccount(db,role+'@example.invalid',role,password)}finally{db.close()}
  await launch(path);
  for(const role of roles){await login(role);users[role]=(await api(role,'')).user.id}
  const {id:org}=await api('admin','',{action:'create_org',name:'가상 종합사회복지관'},201);
  for(const role of roles.slice(1)){await api('admin',org,{action:'invite',email:role+'@example.invalid',role});await api(role,org,{action:'join'})}
  await api('staff','',{action:'create_org',name:'다른 가상 기관'},409);
  const other='second-org',extra=openDatabase(path);
  try{extra.prepare('INSERT INTO organizations VALUES(?,?,?)').run(other,'다른 가상 기관','2025-01-01T00:00:00.000Z');extra.prepare("INSERT INTO members SELECT ?,user_id,email,name,'admin' FROM members WHERE user_id=?").run(other,users.staff)}finally{extra.close()}
  await api('finance',other,undefined,403);
  const year=2025,{id:project}=await api('admin',org,{action:'project_create',year,code:'S01',name:'경로식당',owner:users.staff},201);
  const {id:line}=await api('finance',org,{action:'budget_create',projectId:project,account:'급식비',fund:'보조금',amount:200000},201);
  const {id:proposal}=await api('staff',org,{action:'expense_submit',lineId:line,amount:40000,expenseDate:'2025-12-10',title:'급식 식재료',reason:'가상 구입',approvers:[users.manager]},201);
  await api('finance',org,{action:'document_detail',id:proposal},404);
  await approve('manager',org,proposal);
  const expense=(await api('finance',org)).modules.expenses.find(e=>e.doc_id===proposal);
  const {id:res}=await api('finance',org,{action:'expense_resolve',expenseId:expense.id,party:'가상 업체',approvers:[users.admin]},201);
  await approve('admin',org,res);
  await api('finance',org,{action:'expense_pay',id:expense.id,resolutionId:res,settlementDate:'2025-12-10'});
  const statement=(await api('admin',org)).modules.budgets.find(b=>b.id===line);
  assert.equal(statement.spent,40000);assert.equal(statement.reserved,0);assert.equal(statement.current,200000);
  const {id:metric}=await api('staff',org,{action:'metric_create',projectId:project,name:'참여 인원',unit:'명',plan:Array(12).fill(50)},201);
  await api('staff',org,{action:'metric_save',id:metric,plan:Array(12).fill(50),actual:Array(12).fill(40),version:1});
  const {id:review}=await api('staff',org,{action:'metric_review_submit',metricId:metric,version:2,approvers:[users.manager]},201);
  await approve('manager',org,review);
  const now=Date.now(),local=new Date(now+32400000+600000),end=new Date(+local+1800000),workDate=local.toISOString().slice(0,10),start=local.toISOString().slice(11,16),finish=end.toISOString().slice(11,16);
  const fields={type:'overtime',workDate,start,end:finish,breakMinutes:0,reason:'가상 야간 행사',approvers:[users.manager]};
  const {id:request}=await api('staff',org,{action:'hr_submit',...fields},201);
  await approve('manager',org,request);
  const h=(await api('staff',org)).modules.hr.find(x=>x.doc_id===request);
  Date.now=()=>now+3600000;
  const {id:report}=await api('staff',org,{action:'hr_submit',...fields,type:'report',parentId:h.id},201);
  await approve('manager',org,report);
  await api('admin',org,{action:'hr_mode',userId:users.staff,month:workDate.slice(0,7),mode:'pay',version:0,reason:'가상 보상 결정'});
  const monthly=await api('admin',org,{action:'hr_month_summary',month:workDate.slice(0,7)});
  assert.equal(monthly.rows.find(r=>r.user_id===users.staff).report_approved_minutes,30);
  Date.now=originalNow;
  const doc=(await api('staff',org,{action:'document_detail',id:report})).document;
  assert.match(doc.registration_number,/^\d{4}-\d{6}$/);
  assert.equal(doc.status,'approved');assert.ok(doc.history.length>=2);
  const exported=await api('admin',org,{action:'backup_export'});
  assert.equal(exported.tables.journal.length,1);assert.equal(exported.tables.hr_requests.length,2);
  await createRecoveryBackup(path,backup);await restoreRecoveryBackup(backup,restored);
  await stop();await launch(restored);await api('admin',org,undefined,401);await login('admin');
  const recovered=await api('admin',org);assert.equal(recovered.modules.budgets.find(b=>b.id===line).spent,40000);assert.equal(recovered.documents.find(d=>d.id===report).status,'approved');
 }finally{Date.now=originalNow;if(server?.listening)await stop();await rm(root,{recursive:true,force:true})}
});
