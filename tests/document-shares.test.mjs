import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';
import { documentShareAction, documentShareData } from '../lib/document-shares.mjs';
import { registryAction, registryCounts, visibleDocuments } from '../lib/document-registry.mjs';
import { processAttachment } from '../lib/document-attachments.mjs';

const time='2026-01-02T03:04:05.000Z';
function setup(t){
  const sqlite=openDatabase(':memory:');t.after(()=>sqlite.close());
  const db=officeAdapter(sqlite);
  sqlite.exec(`INSERT INTO organizations VALUES('org','기관','${time}'),('other','다른 기관','${time}')`);
  const member=sqlite.prepare('INSERT INTO members VALUES(?,?,?,?,?)');
  for(const [id,role] of [['author','staff'],['approver','manager'],['admin','admin'],['reader','staff'],['peer','staff'],['gone','retired']])member.run('org',id,id+'@test.local','이름-'+id,role);
  member.run('other','outsider','o@test.local','외부인','admin');
  member.run('other','reader','reader@test.local','겸직','admin');
  for(let i=0;i<31;i++)member.run('org','m'+i,'m'+i+'@test.local','직원'+i,'staff');
  const insert=sqlite.prepare('INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  const doc=(id,status,org='org')=>insert.run(id,org,'author','제목 '+id,'일반 기안','본문',status,'["approver"]',status==='approved'?1:0,1,time,time);
  for(const s of ['pending','approved','rejected','withdrawn'])doc(s,s);
  doc('foreign','approved','other');
  const q=(s,...a)=>{assert.ok(a.length<100,'D1 bind limit');return db.prepare(s).bind(...a)};
  const role=(org,id)=>sqlite.prepare('SELECT role FROM members WHERE org_id=? AND user_id=?').get(org,id)?.role;
  const ctx=(id,org='org')=>({q,db,org,user:{id},m:{role:role(org,id)},one:async(s,...a)=>q(s,...a).first(),all:async(s,...a)=>q(s,...a).all().results,
    now:()=>time,uuid:()=>crypto.randomUUID(),fail:(status,m)=>{throw Object.assign(Error(m),{status})},
    required:(x,n,label)=>{if(typeof x!=='string'||!x.trim()||x.trim().length>n)throw Object.assign(Error(label),{status:400});return x.trim()},result:(d,status=200)=>Response.json(d,{status})});
  const act=async(id,b,org)=>{const r=await documentShareAction(b,ctx(id,org));return {status:r.status,...await r.json()}};
  const add=(id,doc,kind,userIds,org)=>act(id,{action:'doc_share_add',id:doc,kind,userIds},org);
  const audits=action=>sqlite.prepare('SELECT actor_id,document_id,detail FROM audit WHERE action=? ORDER BY rowid').all(action).map(x=>({...x}));
  return {sqlite,ctx,act,add,audits,q};
}

test('permission matrix: kind x document status x role',async t=>{
  const {sqlite,add}=setup(t);
  const allowed={cc:{pending:['author']},view:{approved:['author','approver','admin']}};
  for(const kind of ['cc','view'])for(const status of ['pending','approved','rejected','withdrawn'])for(const who of ['author','approver','admin','peer']){
    const run=add(who,status,kind,['reader']);
    if(allowed[kind][status]?.includes(who)){const r=await run;assert.equal(r.status,201);assert.equal(r.added,1);sqlite.exec('DELETE FROM document_shares')}
    else await assert.rejects(run,{status:who==='peer'?404:403},[kind,status,who].join());
  }
  // Being shared a document gives no right to pass it on.
  await add('author','approved','view',['reader']);
  await assert.rejects(add('reader','approved','view',['peer']),{status:403});
});

test('targets, limits, idempotency and audit',async t=>{
  const {sqlite,add,act,audits}=setup(t);
  for(const bad of [['outsider'],['gone'],['author'],['missing'],['reader','outsider'],[],[1],'reader',Array.from({length:31},(_,i)=>'m'+i)])
    await assert.rejects(add('author','pending','cc',bad),{status:400,message:'기관 직원을 1~30명 선택해 주세요.'});
  await assert.rejects(add('author','pending','other',['reader']),{status:400});
  assert.equal(sqlite.prepare('SELECT count(*) n FROM document_shares').get().n,0);
  assert.equal((await add('author','pending','cc',['reader','reader'])).added,1);
  assert.equal((await add('author','pending','cc',['reader'])).added,0);
  assert.equal((await add('author','pending','cc',['reader','peer'])).added,1);
  assert.deepEqual(audits('참조 지정'),[{actor_id:'author',document_id:'pending',detail:'이름-reader'},{actor_id:'author',document_id:'pending',detail:'이름-peer'}]);
  assert.equal((await add('author','pending','cc',Array.from({length:28},(_,i)=>'m'+i))).added,28);
  await assert.rejects(add('author','pending','cc',['m28']),{status:409});
  assert.equal((await add('author','pending','cc',['m0'])).added,0,'repeating is harmless at the limit');
  assert.ok(audits('참조 지정').every(x=>x.detail.length<=500));
  assert.equal((await add('admin','approved','view',Array.from({length:30},(_,i)=>'m'+i))).added,30);
  assert.equal(audits('공람 지정').length,1);
  assert.equal((await act('m1',{action:'doc_share_list',id:'pending'})).shares.length,30);
});

test('the write itself rechecks state when it changed after the friendly checks',async t=>{
  for(const change of ["UPDATE documents SET status='approved' WHERE id='pending'","UPDATE members SET role='retired' WHERE org_id='org' AND user_id='reader'",
    "UPDATE members SET role='retired' WHERE org_id='org' AND user_id='author'"]){
    const {sqlite,ctx,audits}=setup(t),c=ctx('author');
    const batch=c.db.batch;
    c.db={batch:async s=>{sqlite.exec(change);return batch(s)}};
    await assert.rejects(documentShareAction({action:'doc_share_add',id:'pending',kind:'cc',userIds:['reader']},c),{status:409});
    assert.equal(sqlite.prepare('SELECT count(*) n FROM document_shares').get().n,0);
    assert.equal(audits('참조 지정').length,0);
  }
  const {sqlite,ctx}=setup(t),c=ctx('author'),batch=c.db.batch;
  c.db={batch:async s=>{const i=sqlite.prepare("INSERT INTO document_shares VALUES('org','pending',?,'cc','author',?,NULL)");for(let n=0;n<30;n++)i.run('m'+n,time);return batch(s)}};
  await assert.rejects(documentShareAction({action:'doc_share_add',id:'pending',kind:'cc',userIds:['reader']},c),{status:409});
  assert.equal(sqlite.prepare('SELECT count(*) n FROM document_shares').get().n,30);
});

test('every read path agrees for shared, unshared and other-organization users',async t=>{
  const {sqlite,ctx,act,add,audits}=setup(t);
  sqlite.prepare("INSERT INTO document_attachments VALUES('file','org','approved','붙임.txt',2,'text/plain','aGk=',?)").run(time);
  const attachment=(id,org,action)=>{const url=new URL('https://test.local/api/office');for(const [k,v] of Object.entries({attachment:action,document:'approved',id:'file'}))url.searchParams.set(k,v);return processAttachment(new Request(url),url,ctx(id,org))};
  const search=async(id,b={},org)=>(await (await registryAction({action:'document_search',...b},ctx(id,org))).json()).rows;
  const sees=async(id,org)=>{
    const paths=[async()=>(await visibleDocuments(ctx(id,org))).some(d=>d.id==='approved')||assert.fail(),async()=>(await search(id,{query:'제목 approved'},org)).length||assert.fail(),
      ()=>registryAction({action:'document_detail',id:'approved'},ctx(id,org)),()=>act(id,{action:'doc_share_list',id:'approved'},org),()=>attachment(id,org,'list'),()=>attachment(id,org,'download')];
    const out=[];for(const p of paths){try{await p();out.push(true)}catch(e){assert.ok(e.status===404||e.code==='ERR_ASSERTION',e.stack);out.push(false)}}
    out.push((await registryCounts(ctx(id,org))).total>(org==='other'?1:0));
    return out;
  };
  const yes=Array(7).fill(true),no=Array(7).fill(false);
  assert.deepEqual(await sees('reader'),no);
  await add('approver','approved','view',['reader']);
  assert.deepEqual(await sees('reader'),yes);
  assert.deepEqual(await sees('peer'),no);
  assert.deepEqual(await sees('reader','other'),no,'the same person in another organization sees nothing');
  assert.deepEqual(await sees('outsider','other'),no);
  // A row carrying the wrong organization must not open a document either way.
  sqlite.exec(`INSERT INTO document_shares VALUES('other','approved','peer','view','x','${time}',NULL),('org','foreign','peer','view','x','${time}',NULL)`);
  assert.deepEqual(await sees('peer'),no);
  assert.equal((await documentShareData(ctx('peer'))).shares.unread,0);
  sqlite.exec("DELETE FROM document_shares WHERE user_id='peer'");

  const [row]=await visibleDocuments(ctx('reader'));
  assert.equal(row.share_kind,'view');assert.equal(row.share_read_at,null);assert.equal(row.kind,'일반 기안');
  assert.ok(row.history.some(h=>h.action==='공람 지정'&&h.detail==='이름-reader'));
  assert.equal((await visibleDocuments(ctx('author')))[0].share_kind,null);
  const unread=async()=>[(await registryCounts(ctx('reader'))).shared_unread,(await documentShareData(ctx('reader'))).shares.unread,(await search('reader',{scope:'shared_unread'})).length];
  assert.deepEqual(await unread(),[1,1,1]);
  assert.equal((await search('author',{scope:'shared'})).length,0);
  assert.equal((await search('admin',{scope:'shared'})).length,0);
  await assert.rejects(act('peer',{action:'doc_share_read',id:'approved'}),{status:404});
  await assert.rejects(act('reader',{action:'doc_share_read',id:'approved'},'other'),{status:404});
  assert.equal((await act('reader',{action:'doc_share_read',id:'approved'})).ok,true);
  const read=()=>sqlite.prepare("SELECT read_at FROM document_shares WHERE user_id='reader'").get().read_at;
  const first=read();assert.ok(first);
  await new Promise(r=>setTimeout(r,5));
  await act('reader',{action:'doc_share_read',id:'approved'});
  assert.equal(read(),first);
  assert.equal(audits('공람 확인').length,1);
  assert.deepEqual(await unread(),[0,0,0]);
  assert.equal((await search('reader',{scope:'shared'})).length,1);
  assert.equal(await documentShareAction({action:'other'},ctx('reader')),null);
});

test('browser helpers escape names, gate the form and record reading once',async()=>{
  const sent=[],box={dataset:{shareSection:'d'},innerHTML:''};
  const context=vm.createContext({Date,esc:x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'),date:()=>'일시',org:'org',busy:false,roles:{staff:'일반 직원',manager:'결재 관리자'},say(){},
    memberLabel:id=>context.data.members.find(m=>m.user_id===id)?.name+' · 일반 직원',
    name:id=>context.data.members.find(m=>m.user_id===id)?.name||'직원',lookupDoc:()=>context.d,main:{querySelector:()=>box},
    api:async b=>{sent.push({...b});return b.action==='doc_share_list'?{shares:[{user_id:'x',kind:'view',added_by:'me',created_at:time,read_at:null}]}:{ok:true,added:1}},
    data:{role:'staff',user:{id:'me'},documentCounts:{shared_unread:2},members:[{user_id:'me',name:'나',role:'staff'},{user_id:'x',name:'<b>직원</b>',role:'staff'},{user_id:'y',name:'동료',role:'staff'},{user_id:'z',name:'퇴직자',role:'retired'}]}});
  vm.runInContext(readFileSync(new URL('../public/office/document-shares.js',import.meta.url),'utf8'),context);
  const run=(code,extra={})=>{Object.assign(context,extra);return vm.runInContext(code,context)};
  const picker=run("sharePicker(['x'])");
  assert.match(picker,/<legend>참조 \(선택\)<\/legend>/);assert.match(picker,/value="x" checked/);
  assert.doesNotMatch(picker,/<b>|퇴직자|value="me"|undefined/);
  assert.equal(run('shareTabLabel()'),'공람·참조 (안 읽음 2)');
  await run("shareAfterSubmit('d',[])");assert.equal(sent.length,0);
  const d={id:'d',status:'approved',author_id:'me',approvers:['y']};
  assert.match(run('shareDetail(d,[])',{d}),/공람 보내기/);
  assert.match(run('shareDetail(d,[])',{d:{...d,status:'pending'}}),/data-share-kind="cc"/);
  for(const other of [{...d,author_id:'q',approvers:[]},{...d,status:'rejected'},{...d,status:'pending',author_id:'q',approvers:['me']}])assert.doesNotMatch(run('shareDetail(d,[])',{d:other}),/<form/);
  await run('shareOpened(d)',{d:{...d,author_id:'q',share_kind:'view',share_read_at:null}});
  await run('shareOpened(d)');
  assert.equal(sent.filter(x=>x.action==='doc_share_read').length,1);
  assert.equal(context.data.documentCounts.shared_unread,1);
  assert.match(box.innerHTML,/미확인/);assert.doesNotMatch(box.innerHTML,/<b>|undefined/);
  assert.equal(run("shareSubmit({action:'x'},{})"),false);assert.equal(run('shareClick({dataset:{}})'),false);
});
