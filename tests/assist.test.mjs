import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const c=vm.createContext({document:{addEventListener(){}},org:'',data:{},esc,on:true,orgSettingsNow:()=>({assist:{prompt:c.on}})});
for(const f of ['help','assist'])vm.runInContext(fs.readFileSync('public/office/'+f+'.js','utf8'),c);
const run=(code,args={})=>{Object.assign(c,args);return JSON.parse(vm.runInContext('JSON.stringify('+code+')',c))};

test('the panel appears only when the institution turned it on, and old settings read as off',async()=>{
 assert.match(run('assistPanel("회의록")'),/부탁 글 복사/);c.on=false;assert.equal(run('assistPanel("회의록")'),'');c.on=true;
 const {defaultSettings,normalizeSettings}=await import('../lib/org-settings.mjs'),fail=(s,m)=>{throw Error(m)};
 assert.equal(defaultSettings().assist.prompt,false);
 for(const assist of [{},{prompt:1},{prompt:true,key:'x'}])assert.throws(()=>normalizeSettings({...defaultSettings(),assist},fail),/AI 부탁 글/);
});
test('the request holds the memo and outline only, and refuses obvious personal numbers',()=>{
 const text=run('assistPrompt("회의록"," 설 행사 회의 ")');
 for(const t of ['회의록','설 행사 회의','- 1. 나눈 이야기','지어내지 말고'])assert.ok(text.includes(t),t);
 assert.deepEqual(run('assistPrivate(T)',{T:'900101-1234567 010-1234-5678 a@b.kr'}),['주민등록번호','전화번호','이메일']);
 assert.deepEqual(run('assistPrivate(T)',{T:'2026-01-20까지 100인분, 02-123-4567, 예산 1,200,000원'}),[]);
});
test('markdown answers become headings, lists and tables; markup in them stays text',()=>{
 const html=run('assistHtml(T)',{T:'## 1. 목적\n**돌봄**이 필요합니다.\n\n- 하나\n- 둘\n\n| 항목 | 금액 |\n|---|---:|\n| 강사비 | ○원 |\n\n1. 귀 기관의 발전을\n<img src=x onerror=1>'});
 assert.equal(html,'<h3>1. 목적</h3><p><strong>돌봄</strong>이 필요합니다.</p><ul><li>하나</li><li>둘</li></ul><table><tbody><tr><th>항목</th><th>금액</th></tr><tr><td>강사비</td><td>○원</td></tr></tbody></table><p>1. 귀 기관의 발전을</p><p>&lt;img src=x onerror=1&gt;</p>');
});
test('tables without outer bars, breaks, links and spaced lists survive',()=>{
 const html=run('assistHtml(T)',{T:'항목 | 금액\n--- | ---\n강사비 | 10<br>20\n| - | - |\n\n- 하나\n\n- *둘* [셋](http://x)\n\n> 인용'});
 assert.equal(html,'<table><tbody><tr><th>항목</th><th>금액</th></tr><tr><td>강사비</td><td>10<br>20</td></tr><tr><td>-</td><td>-</td></tr></tbody></table><ul><li>하나</li><li>둘 셋</li></ul><p>인용</p>');
 assert.deepEqual(run('assistPrivate("9001011234567")'),['주민등록번호']);
 assert.equal(run('(assistUsed=true,exampleLeft({title:"",body:"<p>○○에서 진행</p>"}))'),true);assert.equal(run('(assistUsed=false,exampleLeft({title:"",body:"<p>○○에서 진행</p>"}))'),false);
});
