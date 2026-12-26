// Execute the classic browser scripts together, without browser/network access,
// to catch global redeclaration, missing module hooks or render failures.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const files=['zip-lite','xml-lite','xlsx-lite','hwpx-lite','csv','org-settings','work-rules','holidays','org-presets','start-guide','help','assist','attach','leave','modules','approval-lines','operations','accounting','ledgers','treasury','hr-advanced','payroll','people','calendar','letters','board','admin-settings','migration','backup','server-backup','document-shares','delegations','metric-links','audit-chain','invite-link','doc-sheets','documents','work-home','news','office'];
const elements={};
function element(){return {innerHTML:'',textContent:'',hidden:false,addEventListener(){},querySelector(){return {remove(){},addEventListener(){}}},querySelectorAll(){return []},insertAdjacentHTML(_pos,html){this.innerHTML+=html}}}
const document={getElementById:id=>elements[id]??=(element()),addEventListener(){},querySelectorAll(){return []}};
const context=vm.createContext({document,location:{hostname:'office.example.org'},fetch:async()=>({ok:false,status:404,json:async()=>({error:'offline'})}),console,Date,JSON,URL,window:{},setTimeout,clearTimeout});
vm.runInContext(fs.readFileSync('public/demo/editor.js','utf8'),context);
for(const name of files){let s=fs.readFileSync('public/office/'+name+'.js','utf8');if(name==='office')s=s.replace(/\nload\(\);\s*$/,'');vm.runInContext(s,context,{filename:name+'.js'})}
const y=new Date().getFullYear(),p={id:'p',year:y,code:'S1',name:'<사업>',owner_id:'me'},b={id:'b',project_id:'p',account:'급식비',fund:'보조금',original:100000,current:100000,reserved:40000,spent:0,version:1};
const fixture={role:'admin',user:{id:'me',name:'박복지',email:'test@example.invalid'},organization:{id:'org',name:'시험기관'},members:[{user_id:'me',name:'관리자',role:'admin'},{user_id:'other',name:'팀장',role:'manager'}],documents:[],invitations:[],audit:[],adminSettings:{departments:[],memberDepartments:[],templates:[]},modules:{projects:[p],budgets:[b],metrics:[{id:'m',project_id:'p',name:'연인원',unit:'명',plan:Array(12).fill(10),actual:Array(12).fill(5),version:1}],expenses:[],changes:[],hr:[],attendance:[],metricReviews:[],accounting:[],hrAdvanced:{balances:[],corrections:[],monthly:[]}}};
context.fixture=fixture;
vm.runInContext("org='org';data=fixture",context);
for(const k of ['home','calendar','erp','budget','performance','hr','accounting','settings','backup','docs','write','members','audit']) {
 context.active=k;vm.runInContext('tab=active;render()',context);
 const html=elements.section.innerHTML;
 assert.ok(html.length>20,k);assert.ok(!html.includes('undefined'),k+' rendered undefined');
 if(k==='home'){assert.ok(html.includes('처리할 일'));assert.ok(html.includes('내가 올린 문서'))}
 if(k==='backup')assert.ok(html.includes('기존 자료 가져오기'));
 if(k==='write'){assert.ok(html.includes('contenteditable'));assert.ok(html.includes('임시저장'));assert.ok(html.includes('회의록'))}
 if(k==='docs')assert.ok(html.includes('내 임시저장 문서'));
 if(k==='erp')assert.ok(html.includes('&lt;사업&gt;'),'project names must be escaped');
}
context.fixture.role='staff';vm.runInContext("data=fixture;tab='hr';render()",context);
assert.ok(!elements.section.innerHTML.includes('연차 부여량 설정'),'staff shall not see admin action');
vm.runInContext("tab='docs';render()",context);
assert.ok(!elements.main.innerHTML.includes('data-tab="backup"'),'staff cannot navigate backup');
console.log('PASS: all 13 tabs render together; classic script compatibility; role based navigation and escaped text');

// A brand-new institution has one admin and no ERP records. Render the real entry forms.
const blank=structuredClone(fixture);
blank.role='admin';blank.members=blank.members.slice(0,1);blank.documents=[];
blank.modules.projects=[];blank.modules.budgets=[];blank.modules.metrics=[];
context.blank=blank;vm.runInContext("data=blank;tab='home';render()",context);
assert.match(elements.section.innerHTML,/시험기관 시작하기[\s\S]*직원을 초대하면 결재를 나눠 맡길 수 있습니다/);
assert.match(elements.section.innerHTML,/data-action="project_create"/);
assert.doesNotMatch(elements.section.innerHTML,/data-action="budget_create"/);
vm.runInContext("tab='write';render()",context);
assert.match(elements.section.innerHTML,/type="submit" disabled>결재 요청/);
blank.members.push({user_id:'other',name:'팀장',role:'manager'});
blank.modules.projects=[p];vm.runInContext("tab='home';render()",context);
assert.match(elements.section.innerHTML,/직원 초대<span class="sr-only"> 완료/);
assert.match(elements.section.innerHTML,/data-action="budget_create"/);
vm.runInContext("tab='write';render()",context);
assert.match(elements.section.innerHTML,/type="submit">결재 요청/);
console.log('PASS: first-time admin entry, real first project/budget forms, honest approval gate');
