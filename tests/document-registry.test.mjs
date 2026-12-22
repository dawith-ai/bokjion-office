import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync,readdirSync } from 'node:fs';
import { processOffice } from '../lib/office.mjs';
import { visibleDocuments } from '../lib/document-registry.mjs';

const files=readdirSync(new URL('../drizzle/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort();
const load=(db,selected)=>{ for(const file of selected)db.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8')); };
const registryFile=files.find(f=>f.startsWith('0005_'));
const before=files.filter(f=>f<registryFile);
const newTime='2026-12-31T15:00:00.000Z', oldTime='2026-12-31T14:59:59.999Z';

test('deterministic historical registry, KST year rollover, immutable and transaction-safe numbering',()=>{
  const db=new DatabaseSync(':memory:');
  load(db,before);
  db.prepare('INSERT INTO organizations VALUES(?,?,?)').run('org','기관',oldTime);
  db.prepare('INSERT INTO organizations VALUES(?,?,?)').run('other','다른 기관',oldTime);
  const doc=db.prepare('INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  const insert=(id,org,time,kind='일반 기안',created=time)=>doc.run(id,org,'writer','제목',kind,'본문','pending','["reviewer"]',0,1,created,time);
  insert('oldB','org',oldTime);
  insert('oldA','org',oldTime);
  insert('draftPreviously','org',newTime,'업무 협조',oldTime);
  insert('otherA','other',oldTime);
  // Earliest linked activity records the actual historical submission, not draft creation.
  db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?,?)').run('audit','org','writer','draftPreviously','문서 상신','',newTime);
  db.prepare('INSERT INTO document_drafts VALUES(?,?,?,?,?,?,?,?,?,?)').run('private','org','writer','제목','일반 기안','개인 본문','[]',1,oldTime,oldTime);
  load(db,files.filter(f=>f>=registryFile));
  const read=id=>({...db.prepare('SELECT * FROM document_registrations WHERE doc_id=?').get(id)});
  assert.deepEqual(read('oldA'),{doc_id:'oldA',org_id:'org',year:2026,sequence:1,registered_at:oldTime,source:'legacy'});
  assert.equal(read('oldB').sequence,2);
  assert.equal(read('draftPreviously').year,2027);
  assert.equal(read('draftPreviously').sequence,1);
  assert.equal(read('otherA').sequence,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM document_registrations WHERE doc_id=?').get('private').n,0);

  // Live assignment is document kind-independent.
  insert('expense','org',newTime,'지출 품의');
  insert('leave','org',newTime,'휴가 신청');
  insert('otherLive','other',newTime);
  assert.equal(read('expense').sequence,2);
  assert.equal(read('leave').sequence,3);
  assert.equal(read('otherLive').sequence,1);
  assert.equal(read('expense').source,'submitted');
  assert.equal(read('expense').registered_at,newTime);
  // Approval and withdrawal never rewrite registration.
  db.exec("UPDATE documents SET status='rejected',updated_at='2028-01-01T00:00:00Z' WHERE id='expense'");
  assert.equal(read('expense').year,2027);
  assert.equal(read('expense').sequence,2);
  // Both the document insert and registration roll back together.
  db.exec('BEGIN');
  insert('rollback','org',newTime);
  assert.equal(read('rollback').sequence,4);
  db.exec('ROLLBACK');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM document_registrations WHERE doc_id=?').get('rollback').n,0);
  insert('next','org',newTime);
  assert.equal(read('next').sequence,4);
  assert.throws(()=>db.exec("UPDATE document_registrations SET sequence=99 WHERE doc_id='next'"),/immutable/);
  assert.throws(()=>db.exec("DELETE FROM document_registrations WHERE doc_id='next'"),/immutable/);
  assert.throws(()=>db.exec("UPDATE documents SET org_id='other' WHERE id='next'"),/immutable/);
  // REPLACE / IGNORE attempts must not silently bypass unique assignment safeguards.
  assert.throws(()=>db.exec("INSERT OR REPLACE INTO document_registrations VALUES ('next','org',2027,999,'2026-12-31T15:00:00.000Z','submitted')"),/duplicate/);
  db.close();
});

function adapter(db){
  // D1 reports total_changes delta, including the registration trigger. Verify all
  // API callers accept the correct success metadata rather than requiring exactly 1.
  const changes=()=>db.prepare('SELECT total_changes() AS n').get().n;
  return {
    prepare(sql){let args=[];return {bind(...x){args=x;return this},first(){return db.prepare(sql).get(...args)||null},all(){return {results:db.prepare(sql).all(...args)}},run(){const n=changes();const stmt=db.prepare(sql);const results=stmt.columns().length?stmt.all(...args):(stmt.run(...args),[]);return {results,meta:{changes:changes()-n}}}}},
    async batch(stmts){db.exec('BEGIN');try{const out=stmts.map(s=>s.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}},
  };
}
test('ERP and E-HR submission under D1-style change counts, scoped timeline and draft promotion',async()=>{
  const db=new DatabaseSync(':memory:');load(db,files);
  const api=adapter(db);
  const call=async(id,org,b,status=200)=>{
    const response=await processOffice(new Request('https://test.local/api/office'+(org?'?org='+org:''),b?{method:'POST',headers:{origin:'https://test.local','content-type':'application/json'},body:JSON.stringify(b)}:{}),api,{id,email:id+'@test.com',name:id});
    const data=await response.json();assert.equal(response.status,status,JSON.stringify(data));return data;
  };
  const {id:org}=await call('owner','',{action:'create_org',name:'시험 기관'},201);
  const {id:other}=await call('out','',{action:'create_org',name:'별도 기관'},201);
  for(const [id,role] of [['writer','staff'],['review','manager'],['bystander','staff']]){
    await call('owner',org,{action:'invite',email:id+'@test.com',role});
    await call(id,org,{action:'join'});
  }
  const {id:draft}=await call('writer',org,{action:'create_draft',title:'테스트',body:'본문',kind:'일반 기안',approvers:['review']},201);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM document_registrations').get().n,0);
  await call('writer',org,{action:'submit_draft',id:draft,version:1});
  const first=(await call('writer',org)).documents[0];
  assert.match(first.registration_number,/^\d{4}-000001$/);
  assert.equal(first.registration_source,'submitted');
  assert.equal(first.history.length,1);
  assert.equal(first.history[0].action,'문서 상신');
  const year=Number(first.registration_number.slice(0,4));
  await call('review',org,{action:'reject',id:draft,version:first.version,note:'확인 요청'});
  // Inject a mismatched tenant's linked audit entry (no UI endpoint permits this).
  db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?,?)').run('malicious',other,'out',draft,'비공개','외부 내용',oldTime);
  const visible=(await call('writer',org)).documents[0];
  assert.equal(visible.registration_number,first.registration_number);
  assert.equal(visible.status,'rejected');
  assert.ok(visible.history.some(h=>h.action==='결재 반려'&&h.detail==='확인 요청'&&h.actor_id==='review'));
  assert.ok(!visible.history.some(h=>h.detail==='외부 내용'));
  assert.deepEqual((await call('writer',org)).audit,[]);
  assert.equal((await call('review',org)).documents[0].registration_number,first.registration_number);
  assert.equal((await call('bystander',org)).documents.length,0);
  assert.equal((await call('out',other)).documents.length,0);
  await call('out',org,null,403);

  const {id:project}=await call('owner',org,{action:'project_create',year,code:'S01',name:'사업',owner:'writer'},201);
  const {id:line}=await call('owner',org,{action:'budget_create',projectId:project,account:'급식비',fund:'보조금',amount:10000},201);
  const expense={action:'expense_submit',lineId:line,amount:1000,expenseDate:year+'-01-01',title:'품의',reason:'테스트',approvers:['owner']};
  const {id:expenseDoc}=await call('writer',org,expense,201);
  await call('writer',org,{...expense,amount:99999},409);
  const leave={action:'hr_submit',type:'leave',workDate:year+'-12-31',start:'09:00',end:'10:00',breakMinutes:0,reason:'테스트',approvers:['owner']};
  // Leave uses hr-advanced, requires explicit annual leave balance.
  db.prepare('INSERT INTO leave_allocations VALUES(?,?,?,?,1)').run(org,'writer',year,480);
  const {id:leaveDoc}=await call('writer',org,leave,201);
  const docs=(await call('writer',org)).documents;
  assert.equal(docs.find(d=>d.id===expenseDoc).registration_number,year+'-000002');
  assert.equal(docs.find(d=>d.id===leaveDoc).registration_number,year+'-000003');
  await call('owner',org,{action:'approve',id:expenseDoc,version:1});
  const expenseId=(await call('owner',org)).modules.expenses[0].id;
  const {id:resolution}=await call('owner',org,{action:'expense_resolve',expenseId,party:'거래처',approvers:['review']},201);
  const resolutionDoc=(await call('owner',org)).documents.find(d=>d.id===resolution);
  assert.equal(resolutionDoc.registration_number,year+'-000004');
  assert.ok(resolutionDoc.body.includes('원품의 문서 번호: '+year+'-000002'));
  assert.ok(!resolutionDoc.body.includes(expenseDoc));
  const {id:metric}=await call('writer',org,{action:'metric_create',projectId:project,name:'횟수',unit:'회',plan:Array(12).fill(5)},201);
  const {id:reviewDoc}=await call('writer',org,{action:'metric_review_submit',metricId:metric,version:1,approvers:['owner']},201);
  assert.equal((await call('writer',org)).documents.find(d=>d.id===reviewDoc).registration_number,year+'-000005');
  const concurrent=await Promise.all([1,2].map(i=>call('writer',org,{action:'create_doc',title:'동시 기안 '+i,kind:'일반 기안',body:'본문',approvers:['review']},201)));
  assert.deepEqual(db.prepare('SELECT sequence FROM document_registrations WHERE doc_id IN (?,?) ORDER BY sequence').all(...concurrent.map(x=>x.id)).map(x=>x.sequence),[6,7]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM document_registrations WHERE org_id=?').get(org).n,7);
  db.close();
});


test('timeline caps recent visible documents and uses D1-safe query chunks',async()=>{
  const db=new DatabaseSync(':memory:');load(db,files);
  db.prepare('INSERT INTO organizations VALUES(?,?,?)').run('org','기관',oldTime);
  const insert=db.prepare('INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  const audit=db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?,?)');
  for(let i=0;i<205;i++){
    const id='d'+String(i).padStart(3,'0');
    insert.run(id,'org','writer','제목','일반 기안','본문','pending','["reviewer"]',0,1,oldTime,oldTime);
    audit.run('audit'+i,'org','writer',id,'문서 상신','',oldTime);
  }
  for(let i=0;i<105;i++)audit.run('note'+i,'org','writer','d000','활동 기록',String(i),oldTime);
  let queries=0;
  const result=await visibleDocuments({
    all:async(sql,...args)=>{queries++;assert.ok(args.length<=100);return db.prepare(sql).all(...args)},
    org:'org',user:{id:'writer'},m:{role:'staff'},
  });
  assert.equal(queries,4);
  assert.equal(result.length,200);
  assert.equal(result[0].id,'d000');
  assert.equal(result[0].history.length,100);
  assert.equal(result[0].history[0].detail,'5');
  assert.equal(result[0].history.at(-1).detail,'104');
  assert.equal(result[1].history.length,1);
  assert.ok(!result.some(d=>d.id==='d204'));
  db.close();
});

test('server document search finds older records with paging and detaches unauthorized detail',async()=>{
 const db=new DatabaseSync(':memory:');load(db,files);
 db.exec("INSERT INTO organizations VALUES('a','기관','2024'),('b','다른 기관','2024'); INSERT INTO members VALUES('a','writer','w@test.local','김복지','staff'),('a','reviewer','r@test.local','팀장','manager')");
 const insert=db.prepare('INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
 for(let i=0;i<205;i++)insert.run('d'+String(i).padStart(3,'0'),'a','writer',i===204?'오래된 문서':'기안','일반 기안','본문','pending','["reviewer"]',0,1,oldTime,oldTime);
 insert.run('private','b','writer','오래된 문서','일반 기안','본문','pending','["reviewer"]',0,1,oldTime,oldTime);
 const {registryAction,registryCounts}=await import('../lib/document-registry.mjs');
 const ctx={org:'a',user:{id:'writer'},m:{role:'staff'},one:async(s,...a)=>db.prepare(s).get(...a),all:async(s,...a)=>db.prepare(s).all(...a),result:Response.json,required:v=>v,fail:(status,message)=>{throw Object.assign(Error(message),{status})}};
 const search=async b=>await (await registryAction({action:'document_search',...b},ctx)).json();
 assert.equal((await registryCounts(ctx)).total,205);
 assert.equal((await search({page:1})).hasMore,true);
 assert.equal((await search({page:5})).rows.length,5);
 assert.equal((await search({query:'오래된'})).rows[0].id,'d204');
 assert.equal((await search({query:'김복지',scope:'mine'})).rows.length,50);
 assert.equal((await search({scope:'pending'})).rows.length,0);
 assert.equal((await (await registryAction({action:'document_detail',id:'d204'},ctx)).json()).document.id,'d204');
 await assert.rejects(registryAction({action:'document_detail',id:'private'},ctx),{status:404});
 await assert.rejects(registryAction({action:'document_detail',id:'d204'},{...ctx,user:{id:'unrelated'}}),{status:404});
 db.close();
});
