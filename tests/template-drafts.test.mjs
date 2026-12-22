import assert from "node:assert/strict";
import { test } from "node:test";
import { processOffice } from "../lib/office.mjs";
import { officeAdapter, openDatabase } from "../selfhost/database.mjs";

test("custom template drafts autosave private values and attachments, preserve version and scope on submission", async t=>{
  const sqlite=openDatabase(":memory:");
  t.after(()=>sqlite.close());
  const db=officeAdapter(sqlite);
  const transact=db.batch;
  let beforeBatch;
  db.batch=statements=>{
    if(beforeBatch){const callback=beforeBatch;beforeBatch=null;callback()}
    return transact(statements);
  };
  const endpoint="https://test.local/api/office";
  const user=id=>({id,email:id+"@test.local",name:id});
  const req=(actor,org,body,params={},options)=> {
    const url=new URL(endpoint);
    if(org)url.searchParams.set("org",org);
    for(const [k,v] of Object.entries(params)) url.searchParams.set(k,v);
    return processOffice(new Request(url,options||(body?{method:"POST",headers:{origin:url.origin,"content-type":"application/json"},body:JSON.stringify(body)}:{})),db,user(actor));
  };
  const call=async(actor,org,body,status=200)=>{
    const res=await req(actor,org,body);
    const json=await res.json();assert.equal(res.status,status,JSON.stringify(json));return json;
  };
  const {id:org}=await call("admin","",{action:"create_org",name:"기관"},201);
  const {id:other}=await call("author","",{action:"create_org",name:"다른 기관"},201);
  for(const [id,role] of [["author","staff"],["reviewer","manager"],["peer","staff"]]){
    await call("admin",org,{action:"invite",email:user(id).email,role});
    await call(id,org,{action:"join"});
  }
  const {id:dep}=await call("admin",org,{action:"admin_department_create",name:"복지팀"},201);
  await call("admin",org,{action:"admin_member_save",userId:"author",expectedRole:"staff",role:"staff",expectedDepartmentId:"",departmentId:dep});
  const template={name:"교육 신청",kind:"일반 기안",title:"교육 참여",body:"",approvers:["reviewer"],
    fields:[{label:"교육 장소",type:"text",required:true,options:[]},{label:"일시",type:"date",required:false,options:[]}],
    allowedRoles:["staff"],departmentId:dep};
  const {id:templateId}=await call("admin",org,{action:"admin_template_create",...template},201);
  const create={action:"create_draft",templateId,templateVersion:1,title:"교육 참여",body:"",fieldValues:{}};
  await call("peer",org,create,403);
  await call("author",other,create,404);
  await call("author",org,{...create,templateVersion:2},409);
  await call("author",org,{...create,kind:"회의록"},400);
  await call("author",org,{...create,approvers:["admin"]},400);
  await call("author",org,{action:"create_draft",body:"DWTDR1:"+JSON.stringify({})},400);
  const {id,draft}=await call("author",org,create,201);
  assert.equal(draft.status,"draft");
  assert.equal(draft.template.id,templateId);
  assert.equal(draft.template.version,1);
  assert.deepEqual(draft.fieldValues,{f1:"",f2:""});
  assert.deepEqual(draft.approvers,["reviewer"]);
  assert.equal(draft.body,"");
  await call("author",org,{action:"submit_draft",id,version:1},400);
  await call("author",org,{action:"update_draft",id,version:1,fieldValues:{unknown:"x"}},400);
  await call("author",org,{action:"update_draft",id,version:1,approvers:["admin"]},400);
  await call("author",org,{action:"update_draft",id,version:1,templateVersion:9},400);
  const updated=await call("author",org,{action:"update_draft",id,version:1,fieldValues:{f1:"<비공개 장소>",f2:"2026-12-22"},body:"작성 내용"});
  assert.equal(updated.version,2);
  assert.equal(updated.draft.template.fields[0].label,"교육 장소");
  assert.equal((await call("author",org)).drafts[0].body,"작성 내용");
  const bytes="private attachment";
  const upload=await req("author",org,null,{attachment:"upload",document:id,filename:"교육자료.txt"},{method:"POST",headers:{origin:"https://test.local","content-type":"application/octet-stream"},body:bytes});
  assert.equal(upload.status,201);
  const {attachment}=await upload.json();
  for(const [actor,workspace] of [["admin",org],["reviewer",org],["peer",org],["author",other]]){
    const otherData=await call(actor,workspace);
    assert.deepEqual(otherData.drafts,[]);
    assert.equal((await req(actor,workspace,null,{attachment:"download",document:id,id:attachment.id})).status,404);
    await call(actor,workspace,{action:"update_draft",id,version:2,body:"private leak"},404);
  }
  const backup=await call("admin",org,{action:"backup_export"});
  assert.doesNotMatch(JSON.stringify(backup),/비공개 장소|교육자료.txt/);
  beforeBatch=()=>sqlite.prepare("DELETE FROM member_departments WHERE org_id=? AND user_id='author'").run(org);
  await call("author",org,{action:"submit_draft",id,version:2},409);
  assert.equal((await call("author",org)).drafts[0].id,id);
  await call("author",org,{action:"submit_draft",id,version:2},403);
  // A stale/unauthorized draft is still readable/editable by its owner, not submittable.
  const after=await call("author",org,{action:"update_draft",id,version:2,fieldValues:{f1:"<비공개 장소>",f2:"2026-12-22"}});
  sqlite.prepare("INSERT INTO member_departments VALUES(?,?,?)").run(org,"author",dep);
  const result=await call("author",org,{action:"submit_draft",id,version:after.version});
  assert.equal(result.id,id);
  assert.deepEqual((await call("author",org)).drafts,[]);
  const [document]=(await call("reviewer",org)).documents;
  assert.equal(document.id,id);
  assert.equal(document.kind,"일반 기안");
  assert.deepEqual(document.approvers,["reviewer"]);
  assert.match(document.body,/DWDOC1:.*교육 장소.*&lt;비공개 장소&gt;.*2026-12-22.*작성 내용/);
  assert.doesNotMatch(document.body,/DWTDR1:/);
  assert.match(document.registration_number,/\d{4}-\d+/);
  for(const actor of ["author","reviewer","admin"]){
    const res=await req(actor,org,null,{attachment:"download",document:id,id:attachment.id});
    assert.equal(res.status,200);
    assert.equal(await res.text(),bytes);
  }
  assert.equal((await req("peer",org,null,{attachment:"download",document:id,id:attachment.id})).status,404);
  const {id:stale}=await call("author",org,create,201);
  await call("author",org,{action:"update_draft",id:stale,version:1,fieldValues:{f1:"장소",f2:"2026-02-30"}});
  await call("author",org,{action:"submit_draft",id:stale,version:2},400);
  await call("author",org,{action:"update_draft",id:stale,version:2,fieldValues:{f1:"장소",f2:"2026-02-28"}});
  await call("admin",org,{action:"admin_template_save",id:templateId,version:1,...template,fields:[{label:"변경된 항목",type:"text",required:true,options:[]}]});
  await call("author",org,{action:"submit_draft",id:stale,version:3},409);
  assert.equal((await call("author",org)).drafts[0].template.fields[0].label,"교육 장소");
  assert.equal((await call("reviewer",org)).documents[0].body,document.body);
  await call("author",org,{action:"delete_draft",id:stale,version:3});
  assert.deepEqual((await call("author",org)).drafts,[]);
});
