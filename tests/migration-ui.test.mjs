import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const context=extra=>{
 const c=vm.createContext({document:{addEventListener(){}},TextDecoder,...extra});
 for(const s of ['csv','migration'])vm.runInContext(fs.readFileSync('public/office/'+s+'.js','utf8'),c);
 return c;
};
const c=context();
// Values cross the vm realm as JSON; a thrown Error keeps its message.
const run=(code,args={},ctx=c)=>{Object.assign(ctx,args);const s=vm.runInContext('JSON.stringify('+code+')',ctx);return s===undefined?undefined:JSON.parse(s)};
const build=(rows,type,extra={})=>run('migBuild({rows:R,header:H,map:migAutoMap(migHeader(R,H),T),type:T,...X})',{R:rows,T:type,H:extra.header??0,X:extra});

test('CSV and pasted cells keep quotes, tabs and Excel text encodings',()=>{
 assert.deepEqual(run('migCsv(s)',{s:'사업코드,사업명\nA,"사업, 이름"'}),[['사업코드','사업명'],['A','사업, 이름']]);
 assert.deepEqual(run('migCsv(s)',{s:'품목\t수량\n12" 모니터\t3'}),[['품목','수량'],['12" 모니터','3']]);
 assert.deepEqual(run('migCsv(s)',{s:'사업 목록\n코드\t금액\nA\t1,000'}),[['사업 목록'],['코드','금액'],['A','1,000']]);
 assert.throws(()=>run('migCsv(s)',{s:'a\n"b'}),/따옴표/);
 const utf16=Uint8Array.from([255,254,...Buffer.from('사업\tA','utf16le')]);
 assert.equal(run('migDecode(b)',{b:utf16.buffer}),'사업\tA');
 assert.equal(run('migDecode(b)',{b:Uint8Array.from([0xbb,0xe7,0xbe,0xf7]).buffer}),'사업');
});
test('columns connect by standard name, alias and unit suffix, never by guess',()=>{
 const map=(row,type)=>run('migAutoMap(row,type)',{row,type});
 assert.deepEqual(map(['연번','프로그램 코드','프로그램명','담당'],'projects'),{code:1,name:2,owner:3});
 assert.deepEqual(map(['코드','과 목','재원구분','예산액(원)'],'budgets'),{code:0,account:1,fund:2,amount:3});
 assert.deepEqual(map(['코드','예산액(천원)'],'budgets'),{code:0});
 assert.deepEqual(map(['성명','이메일','총연차'],'leave'),{member:1,days:2});
 assert.deepEqual(map(['코드','금액','금액'],'budgets'),{code:0},'two equal columns stay unconnected');
 const m=map(['사업코드','지표','단위','1월 계획','목표12월','1월','12월실적'],'metrics');
 assert.deepEqual([m.plan1,m.plan12,m.actual1,m.actual12],[3,4,5,6]);
});
test('header row is found under title rows; two-line month headers are told apart',()=>{
 const rows=[['2026년 사업 목록','',''],['','',''],['코드','사업','담당'],['S1','돌봄','김복지']];
 assert.equal(run('migGuessHeader(rows,"projects")',{rows}),2);
 const two=[['','','','목표','','실적',''],['코드','지표','단위','1월','2월','1월','2월'],['S1','연인원','명','10','20','3','']];
 assert.equal(run('migGuessHeader(rows,"metrics")',{rows:two}),1);
 const r=build(two,'metrics',{header:1});
 assert.deepEqual(r.records[0].data.plan.slice(0,3),[10,20,0]);
 assert.deepEqual(r.records[0].data.actual.slice(0,3),[3,0,0]);
 const merged=[['코드','지표','단위','목표','실적'],['','','','1월','1월'],['S1','연인원','명','10','3']];
 assert.equal(run('migGuessHeader(rows,"metrics")',{rows:merged}),1);
 assert.deepEqual(run('migAutoMap(migHeader(rows,1),"metrics")',{rows:merged}),{code:0,name:1,unit:2,plan1:3,actual1:4});
});
test('numbers are cleaned; anything else is reported',()=>{
 const values=['1,234원',' ₩ 5 ','-','12명','3회','7.5일','1E7',''];
 assert.deepEqual(run('v.map(migNumber)',{v:values}),[1234,5,0,12,3,7.5,1e7,null]);
 assert.deepEqual(run('["-5","1000천원","#REF!"].map(x=>Number.isNaN(migNumber(x)))'),[true,true,true]);
});
test('total rows and spacers are skipped with original row numbers',()=>{
 const rows=[['2026 예산'],['코드','과목','재원','예산액'],['S1','급식비','보조금','1,000'],['','','',''],['S1','소계','','1,000'],['','','','1,000'],['합 계','','','1,000'],['S2','운영비','자부담','12.5'],['','수용비','자부담','5'],['S1','급식비','보조금','7']];
 const r=build(rows,'budgets',{header:1});
 assert.deepEqual(r.records,[{row:3,data:{code:'S1',account:'급식비',fund:'보조금',amount:1000}}]);
 assert.deepEqual(r.skipped,[5,6,7]);
 assert.deepEqual(r.errors.map(e=>e.row),[8,9,10]);
 assert.match(r.errors[0].message,/정수/);assert.match(r.errors[1].message,/병합/);assert.match(r.errors[2].message,/3행/);
});
test('required and doubled columns stop before any request',()=>{
 assert.throws(()=>build([['예산과목','재원','본예산'],['급식비','보조금','1']],'budgets'),/필수 열을 연결하세요: 사업코드/);
 assert.throws(()=>run('migBuild({rows:R,header:0,map:{code:0,name:0},type:"projects"})',{R:[['코드'],['A']]}),/같은 열/);
 assert.throws(()=>build([['코드','지표','단위'],['A','인원','명']],'metrics'),/월별/);
 assert.throws(()=>build([['코드','사업명'],...Array.from({length:5001},(_,i)=>['S'+i,'이름'])],'projects'),/5,000행/);
});
test('defaults: project owner, staff role, already registered rows',()=>{
 const p=build([['코드','사업명','담당자'],['A','가',''],['B','나','lee@example.test']],'projects',{ownerId:'me'});
 assert.deepEqual(p.records.map(r=>r.data.owner),['me','lee@example.test']);
 const s=build([['메일','소속'],['a@example.test','돌봄팀'],['A@example.test','']],'staff');
 assert.deepEqual(s.records,[{row:2,data:{email:'a@example.test',role:'일반 직원',department:'돌봄팀'}}]);
 assert.equal(s.errors[0].row,3);
 const d=run('migBuild({rows:R,header:0,map:{code:0,name:1},type:"projects",done:new Set([2])})',{R:[['코드','사업명'],['A','가'],['B','나']]});
 assert.deepEqual(d.records.map(r=>r.row),[3]);
});
test('batches stay within 300 rows and the byte limit',()=>{
 const small=Array.from({length:601},(_,i)=>({row:i+2,data:{code:'S'+i}}));
 assert.deepEqual(run('migBatches(list).map(b=>b.length)',{list:small}),[300,300,1]);
 const large=Array.from({length:300},(_,i)=>({row:i+2,data:{name:'가'.repeat(300)}}));
 const batches=run('migBatches(list)',{list:large});
 assert.ok(batches.length>1);assert.equal(batches.flat().length,300);
 assert.ok(batches.every(b=>Buffer.byteLength(JSON.stringify(b.map(r=>r.data)))<=170000));
});
test('server rows map back to the sheet; a failed batch reports what was registered',async()=>{
 const list=Array.from({length:450},(_,i)=>({row:i+10,data:{code:'S'+i,name:'사업'}})),sent=[];
 c.built={records:list,errors:[]};
 c.send=async b=>{sent.push(b);return b.offset?{ok:false,errors:[{row:b.offset+2+4,message:'중복'}],rows:[]}:{ok:true,errors:[],rows:b.rows}};
 const p=JSON.parse(await vm.runInContext('migPreview(send,"projects",2026,built).then(JSON.stringify)',c));
 assert.deepEqual(sent.map(b=>[b.offset,b.rows.length]),[[0,300],[300,150]]);
 assert.deepEqual(p.errors,[{row:314,message:'중복'}]);
 c.list=list;const commit=async error=>{c.send=async b=>{if(b.offset)throw error;return {ok:true}};return JSON.parse(await vm.runInContext('migCommit(send,"projects",2026,list).then(JSON.stringify)',c))};
 const refused=await commit(Object.assign(Error('306행: 중복'),{status:409}));
 assert.equal(refused.message,'309행까지 등록되었습니다. 310행부터는 등록되지 않았습니다.');
 assert.equal(refused.reason,'314행: 중복');assert.equal(refused.done.length,300);
 const lost=await commit(Error('fetch failed'));
 assert.match(lost.message,/309행까지 등록되었습니다\. 310행~459행은/);assert.doesNotMatch(lost.message,/등록되지 않았습니다/);
});
test('one person written two ways is caught after the server resolves them',async()=>{
 c.built={records:[{row:2,data:{member:'김복지',days:15}},{row:3,data:{member:'kim@example.test',days:15}}],errors:[]};
 c.send=async b=>({ok:true,errors:[],rows:b.rows.map(r=>({...r,member:'kim'}))});
 const p=JSON.parse(await vm.runInContext('migPreview(send,"leave",2026,built).then(JSON.stringify)',c));
 assert.deepEqual(p.errors.map(e=>e.row),[3]);
});
test('file loading uses XlsxLite and explains what cannot be read',async()=>{
 const load=(ctx,file,text='')=>{Object.assign(ctx,{file,text});return vm.runInContext('migLoad(file,text).then(JSON.stringify)',ctx).then(JSON.parse)};
 const file=(name,size=10,body='')=>({name,size,arrayBuffer:async()=>Uint8Array.from(Buffer.from(body)).buffer});
 const x=context({XlsxLite:{read:async()=>[{name:'빈 시트',rows:[]},{name:'사업',rows:[['코드'],['A']]}]}});
 assert.deepEqual(await load(x,file('a.xlsx')),[{name:'사업',rows:[['코드'],['A']]}]);
 await assert.rejects(load(c,file('a.xlsx')),/엑셀 읽기 모듈/);
 await assert.rejects(load(x,file('a.xls')),/\.xlsx/);
 await assert.rejects(load(x,file('a.xlsx',5242881)),/5MB/);
 await assert.rejects(load(x,file('a.csv',1048577)),/1MB/);
 await assert.rejects(load(x,file('a.csv'),'코드'),/하나만/);
 await assert.rejects(load(x,undefined,'코드'),/찾지 못했습니다/);
 assert.equal((await load(x,file('a.csv',10,'코드,사업명\nA,가')))[0].rows[1][1],'가');
});
test('the error sheet keeps the original rows and adds one column',()=>{
 assert.deepEqual(run('migErrorSheet(rows,1,errors)',{rows:[['제목'],['코드','이름'],['A','가'],['B']],errors:[{row:4,message:'이름 없음'},{row:4,message:'중복'}]}),
  [['제목','',''],['코드','이름','오류'],['A','가',''],['B','','이름 없음 중복']]);
});
test('section renders escaped names, five types and hides retired staff',()=>{
 const x=context({esc:v=>String(v??'').replace(/</g,'&lt;'),roles:{admin:'기관 관리자'},data:{user:{id:'me'},members:[{user_id:'me',name:'<b>',role:'admin'},{user_id:'old',name:'떠난 사람',role:'retired'}],adminSettings:{departments:[{name:'<돌봄>'}]}}});
 const html=run('migrationSection()',{},x);
 for(const t of ['기존 자료 가져오기','사업 목록','예산 편성','월별 목표·실적','직원 초대','연차 부여','열 연결 확인','&lt;b>','&lt;돌봄>'])assert.ok(html.includes(t),t);
 assert.ok(!html.includes('떠난 사람')&&!html.includes('undefined')&&!html.includes('style='));
});
test('merged text cells are read from their first row, amounts are not, and named subtotals are skipped',()=>{
 const rows=[['사업명','과목','재원','예산액'],['경로식당','급식비','보조금','1,000'],['','운영비','','500'],['','사무비 소계','','1,500'],['','수용비','','']];
 const r=build(rows,'budgets',{merges:[[0,1,4],[2,1,4],[3,2,4]]});
 assert.deepEqual(r.records.map(x=>x.data),[{code:'경로식당',account:'급식비',fund:'보조금',amount:1000},{code:'경로식당',account:'운영비',fund:'보조금',amount:500}]);
 assert.deepEqual(r.skipped,[4]);assert.deepEqual(r.errors.map(e=>e.row),[5]);assert.match(r.errors[0].message,/본예산 칸이 비어/);
 assert.equal(build([['코드','사업명'],['','가'],['A','나']],'projects',{merges:[[0,0,1]]}).errors.length,1,'a merged title never fills data');
});
test('a project sheet without codes is numbered past the existing ones and never registered twice',()=>{
 const rows=[['사업명','담당'],['경로식당','김복지'],['방과후 1-1',''],['방과후 11',''],['경로 식당',''],['이미있음','']];
 const r=build(rows,'projects',{ownerId:'me',existing:[{code:'S002',name:'이미 있음'}]});
 assert.deepEqual(r.records.map(x=>[x.data.code,x.data.name]),[['S001','경로식당'],['S003','방과후 1-1'],['S004','방과후 11']]);
 assert.deepEqual(r.errors.map(e=>e.row),[5,6]);assert.ok(r.numbered);
 assert.deepEqual(build([['연번','사업명'],['1','가'],['합계','3개 사업']],'projects').skipped,[3]);
 assert.match(build([['사업코드','사업명'],['','가']],'projects').errors[0].message,/사업코드 칸이 비어/);
});
test('a password-protected workbook is explained',async()=>{
 const x=context({XlsxLite:{read:async()=>{throw Error('no')}},f:{name:'a.xlsx',size:9,arrayBuffer:async()=>Uint8Array.from([208,207,17,224,1]).buffer}});
 await assert.rejects(vm.runInContext('migLoad(f,"")',x),/암호/);
});
test('merged totals are skipped, real names ending in 합계 are kept outside budgets',()=>{
 const rows=[['사업명','과목','재원','예산액'],['가','급식비','보조금','1'],['합계','','','1'],['','','','1']];
 const r=build(rows,'budgets',{merges:[[0,2,3]]});
 assert.deepEqual([r.skipped,r.errors],[[3,4],[]]);
 assert.equal(build([['사업코드','성과지표','단위','1월목표'],['A','이용인원 합계','명','3']],'metrics').records.length,1);
 assert.deepEqual(build([['이름','연차'],['김복지','15'],['합계','15']],'leave').skipped,[3]);
 assert.equal(run('migSkipped(rows,[3,4])',{rows}),'3행 합계, 4행 이름 없음');
});
test('after a lost response, re-reading the projects numbers the rest without a clash',()=>{
 const rows=[['사업명'],...Array.from({length:6},(_,i)=>['사업 '+i])],first=build(rows,'projects').records;
 const again=build(rows,'projects',{existing:first.slice(0,4).map(r=>r.data),done:new Set([2,3])});
 assert.deepEqual(again.errors.map(e=>[e.row,/이미 등록된/.test(e.message)]),[[4,true],[5,true]]);
 assert.deepEqual(again.records.map(r=>r.data.code),['S005','S006']);
});
test('finance staff can press the import buttons they are shown, other staff cannot',async()=>{
 for(const [role,ran] of [['admin',true],['finance',true],['lead',false],['member',false]]){
  const x=context({data:{role},org:'o',busy:false}),f={querySelectorAll:()=>[],isConnected:true};let hit=false;
  await x.migBusy(f,'message',async()=>{hit=true});
  assert.equal(hit,ran,role);
 }
});
