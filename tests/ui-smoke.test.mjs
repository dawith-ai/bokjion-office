// Execute the classic browser scripts together, without browser/network access,
// to catch global redeclaration, missing module hooks or render failures.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const files=['csv','modules','operations','accounting','hr-advanced','admin-settings','migration','backup','documents','work-home','office'];
const elements={};
function element(){return {innerHTML:'',textContent:'',hidden:false,addEventListener(){},querySelector(){return {remove(){},addEventListener(){}}},querySelectorAll(){return []},insertAdjacentHTML(_pos,html){this.innerHTML+=html}}}
const document={getElementById:id=>elements[id]??=(element()),addEventListener(){}};
const context=vm.createContext({document,console,Date,JSON,URL,window:{},setTimeout,clearTimeout});
vm.runInContext(fs.readFileSync('public/demo/editor.js','utf8'),context);
for(const name of files){let s=fs.readFileSync('public/office/'+name+'.js','utf8');if(name==='office')s=s.replace(/\nload\(\);\s*$/,'');vm.runInContext(s,context,{filename:name+'.js'})}
const y=new Date().getFullYear(),p={id:'p',year:y,code:'S1',name:'<사업>',owner_id:'me'},b={id:'b',project_id:'p',account:'급식비',fund:'보조금',original:100000,current:100000,reserved:40000,spent:0,version:1};
const fixture={role:'admin',user:{id:'me',name:'박복지',email:'test@example.invalid'},organization:{id:'org',name:'시험기관'},members:[{user_id:'me',name:'관리자',role:'admin'},{user_id:'other',name:'팀장',role:'manager'}],documents:[],invitations:[],audit:[],adminSettings:{departments:[],memberDepartments:[],templates:[]},modules:{projects:[p],budgets:[b],metrics:[{id:'m',project_id:'p',name:'연인원',unit:'명',plan:Array(12).fill(10),actual:Array(12).fill(5),version:1}],expenses:[],changes:[],hr:[],attendance:[],metricReviews:[],accounting:[],hrAdvanced:{balances:[],corrections:[],monthly:[]}}};
context.fixture=fixture;
vm.runInContext("org='org';data=fixture",context);
for(const k of ['home','erp','budget','performance','hr','accounting','settings','backup','docs','write','members','audit']) {
 context.active=k;vm.runInContext('tab=active;render()',context);
 const html=elements.section.innerHTML;
 assert.ok(html.length>20,k);assert.ok(!html.includes('undefined'),k+' rendered undefined');
 if(k==='home'){assert.ok(html.includes('처리할 결재'));assert.ok(html.includes('업무 바로가기'))}
 if(k==='backup')assert.ok(html.includes('기존 ERP 사업·실적 이관'));
 if(k==='write'){assert.ok(html.includes('contenteditable'));assert.ok(html.includes('임시저장'));assert.ok(html.includes('회의록'))}
 if(k==='docs')assert.ok(html.includes('내 임시저장 문서'));
 if(k==='erp')assert.ok(html.includes('&lt;사업&gt;'),'project names must be escaped');
}
context.fixture.role='staff';vm.runInContext("data=fixture;tab='hr';render()",context);
assert.ok(!elements.section.innerHTML.includes('연차 부여량 설정'),'staff shall not see admin action');
vm.runInContext("tab='docs';render()",context);
assert.ok(!elements.main.innerHTML.includes('data-tab="backup"'),'staff cannot navigate backup');
console.log('PASS: all 12 tabs render together; classic script compatibility; role based navigation and escaped text');
