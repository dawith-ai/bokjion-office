import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const code=fs.readFileSync(new URL('../public/office/documents.js',import.meta.url),'utf8');
function harness(){
  const fields={kind:'일반 기안',title:'기안',body:'본문'};
  const form={dataset:{action:'compose_document'}},status={textContent:''};
  const calls=[];
  const context=vm.createContext({
    main:{querySelector:s=>s.includes('status')?status:form},
    DawithEditor:{sync:()=>true},metricLinkRead:()=>[],orgModuleOn:()=>true,readKindInputs:()=>({}),joinKindBody:(kind,values,body)=>body,sharePicked:()=>[],metricLinkSync:async()=>{}, document:{addEventListener(){}},window:{addEventListener(){}},
    FormData:class{[Symbol.iterator](){return Object.entries(fields)[Symbol.iterator]()}},
    Date,JSON,Set,Error,URLSearchParams,clearTimeout(){},setTimeout(){return 1},
    tab:'write',chain:['reviewer'],coopNow:()=>[],busy:false,data:{drafts:[]},
    say(){},confirm:()=>false,
    api:async payload=>{calls.push(payload);return {id:'d1',version:calls.length,draft:{...payload,id:'d1',version:calls.length,status:'draft'}}}
  });
  vm.runInContext(code,context);
  return {context,fields,calls,status,run:s=>vm.runInContext(s,context)};
}
test('automatic saves create once, update versioned draft, and update the document list',async()=>{
 const {run,fields,calls,status}=harness();
 run("savedKey=composerKey({kind:'일반 기안',title:'',body:'',approvers:[]})");
 await run('autoSaveComposer()');
 assert.equal(calls[0].action,'create_draft');
 assert.equal(run('data.drafts[0].id'),'d1');
 assert.match(status.textContent,/서버 저장 완료/);
 await run('autoSaveComposer()');assert.equal(calls.length,1);
 fields.body='수정한 본문';await run('autoSaveComposer()');
 assert.equal(calls[1].action,'update_draft');assert.equal(calls[1].version,1);
 assert.equal(run('data.drafts[0].body'),'수정한 본문');assert.equal(run('composerDirty()'),false);
});
test('a version conflict retains local content and prevents automatic overwrite',async()=>{
 const {run,context,fields,calls,status}=harness();
 await run('autoSaveComposer()');fields.body='새 내용';
 context.api=async()=>{throw Object.assign(new Error('충돌'),{status:409})};
 await run('autoSaveComposer()');
 assert.equal(run('saveConflict'),true);assert.equal(run('composerDirty()'),true);
 assert.equal(run('leaveComposer()'),false);assert.match(status.textContent,/실패/);
 await run('autoSaveComposer()');
 assert.equal(calls.length,1);assert.equal(fields.body,'새 내용');assert.equal(run('data.drafts[0].body'),'본문');
});

test('custom composer sends only template identity, version and values, never client metadata; values trigger autosave',async()=>{
 const {run,context,fields,calls}=harness();
 fields.body='';fields.title='맞춤';
 const f=context.main.querySelector('form');
 // The DWDOC editor sync is stubbed, the actual typed field has a mutable value.
 const input={dataset:{fieldValue:'f1'},value:''};
 f.querySelectorAll=()=>[input];
 run("composerState={kind:'일반 기안',title:'맞춤',body:'',approvers:['reviewer'],template:{id:'education',name:'교육',kind:'일반 기안',version:2,approvers:['reviewer'],fields:[{id:'f1',label:'교육 장소',required:true}]},fieldValues:{f1:''}}");
 await run('autoSaveComposer()');
 assert.equal(calls[0].action,'create_draft');
 assert.equal(calls[0].templateId,'education');
 assert.equal(calls[0].templateVersion,2);
 assert.deepEqual(JSON.parse(JSON.stringify(calls[0].fieldValues)),{f1:''});
 assert.equal(Object.hasOwn(calls[0],'template'),false);
 input.value='<장소>';context.esc=s=>String(s).replaceAll('<','&lt;').replaceAll('>','&gt;');
 assert.match(run('composerPreviewBody(readComposer(composerForm()))'),/&lt;장소&gt;/);
 assert.equal(run('composerDirty()'),true);
 await run('autoSaveComposer()');
 assert.equal(calls[1].action,'update_draft');
 assert.equal(calls[1].fieldValues.f1,'<장소>');
 assert.equal(run('composerDirty()'),false);
});
