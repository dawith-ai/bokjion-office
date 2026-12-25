import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const c=vm.createContext({document:{addEventListener(){}},org:'',data:{role:'staff'},assistUsed:false,orgModuleOn:()=>true,visibleKinds:()=>['회의록','공문']});
vm.runInContext(fs.readFileSync('public/office/help.js','utf8'),c);
const run=code=>JSON.parse(vm.runInContext('JSON.stringify('+code+')',c));
const ids=()=>run('helpVisible().flatMap(([,items])=>items.map(x=>x[0]))');

test('help shows only what the role and the enabled menus allow',()=>{
 c.data.role='staff';assert.ok(ids().includes('buy')&&!ids().some(x=>['approve','pay','hire'].includes(x)));
 c.data.role='finance';assert.ok(ids().includes('pay')&&ids().includes('approve')&&!ids().includes('hire'));
 c.data.role='admin';assert.ok(ids().includes('hire'));assert.equal(new Set(ids()).size,ids().length);
 c.orgModuleOn=k=>k!=='budget';assert.ok(!ids().includes('buy'));c.orgModuleOn=()=>true;
 assert.ok(ids().includes('meeting')&&!ids().includes('daily'),'hidden document kinds are left out');
});
test('every document kind has an example that is caught until it is edited',async()=>{
 const {generalDocumentKinds}=await import('../lib/document-kinds.mjs');
 const examples=run('kindExamples');assert.deepEqual(Object.keys(examples).sort(),[...generalDocumentKinds].sort());
 const left=(title,body)=>{Object.assign(c,{T:title,B:body});return run('exampleLeft({title:T,body:B})')};
 for(const [title,body] of Object.values(examples)){assert.ok(left(title,'')||left('',body));assert.ok(left('',body))}
 for(const text of ['김○○ 어르신 상담','이용자 ○○○님','○○동 방문','○일시: 3월 2일','○시설 현황','○회의 안건','○○시 ○○구','<td>○○○</td>'])assert.equal(left('',text),false,text);
 for(const text of ['<p>급식을 ○월 5일에 합니다</p>','<li>참여 인원: ○명</li>','<p>○○월 ○○일 진행</p>','<p>예산 ○○원</p>'])assert.equal(left('',text),true,text);
});
