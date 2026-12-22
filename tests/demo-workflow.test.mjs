import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

function demo() {
  const elements={};
  const element = () => ({innerHTML:'',textContent:'',value:'',style:{},focus(){},querySelectorAll(){return []}});
  const document={querySelector:s=>elements[s]??=element(),addEventListener(){}};
  let persisted;
  const localStorage={getItem(){return null},setItem(_k,v){persisted=JSON.parse(v)}};
  class FixedDate extends Date { constructor(...xs){super(...(xs.length?xs:['2026-12-22T00:00:00Z']))} static now(){return Date.parse('2026-12-22T00:00:00Z')}; }
  const context=vm.createContext({document,localStorage,Date:FixedDate,structuredClone,window:{scrollTo(){}},setTimeout(){return 1},clearTimeout(){},console});
  vm.runInContext(fs.readFileSync('public/demo/app.js','utf8'),context);
  return { run:s=>vm.runInContext(s,context),elements,persisted:()=>persisted };
}

test('demo November HR closing blocks unresolved records and unauthorized roles, allows versioned reopen',()=>{
 const {run,elements,persisted}=demo();
 assert.match(elements['#app'].innerHTML,/체험.*(가이드|모드)/);
 assert.equal(run("hrCloseMonth='2026-11';demoHrBlockers(hrCloseMonth).count"),1);
 run("db.role='staff';setDemoHrMode('staff','pay');changeDemoHrClosure(hrCloseMonth,true,0,'권한 없음')");
 assert.equal(run("isDemoMonthClosed(hrCloseMonth)"),false);
 run("db.role='admin';page='hr';render()");
 assert.match(elements['#app'].innerHTML,/근태 월별 집계·마감/);
 run("changeDemoHrClosure(hrCloseMonth,true,0,'보상 미확정')");
 assert.equal(run("isDemoMonthClosed(hrCloseMonth)"),false);
 run("setDemoHrMode('staff','pay')");
 assert.equal(run("demoHrBlockers(hrCloseMonth).count"),0);
 run("db.docs.find(d=>d.id==='d6').status='rejected'");
 assert.equal(run("demoHrBlockers(hrCloseMonth).unreported.length"),1);
 run("changeDemoHrClosure(hrCloseMonth,true,0,'결과 미보고');db.docs.find(d=>d.id==='d6').status='approved'");
 assert.equal(run("isDemoMonthClosed(hrCloseMonth)"),false);
 run("db.docs.push({id:'pending',author:'staff',type:'휴가신청',status:'pending',eventDate:'2026-11-16',line:['manager'],stage:0});db.attendance.push({date:'2026-11-16',actor:'staff',in:'2026-11-16T09:00:00+09:00',out:''});");
 assert.equal(run("demoHrBlockers(hrCloseMonth).count"),2);
 run("changeDemoHrClosure(hrCloseMonth,true,0,'미처리 기록');db.docs.pop();db.attendance.pop()");
 assert.equal(run("isDemoMonthClosed(hrCloseMonth)"),false);
 run("changeDemoHrClosure(hrCloseMonth,true,0,'월 정산 완료')");
 assert.equal(run("isDemoMonthClosed(hrCloseMonth)"),true);
 assert.equal(persisted().hrClosures['2026-11'].version,1);
 assert.match(run("validateExtra({type:'휴가신청',eventDate:'2026-11-16'})"),/마감/);
 run("db.docs.push({id:'late',author:'staff',type:'휴가신청',status:'pending',eventDate:'2026-11-16',line:['manager'],stage:0});db.role='manager';current='late';decide(true)");
 assert.equal(run("db.docs.at(-1).status"),'pending');
 run("db.docs.pop();db.role='admin'");
 run("setDemoHrMode('staff','time_off');changeDemoHrClosure(hrCloseMonth,false,0,'오래된 버전')");
 assert.equal(run("db.hrModes[hrCloseMonth].staff"),"pay");
 assert.equal(run("isDemoMonthClosed(hrCloseMonth)"),true);
 run("changeDemoHrClosure(hrCloseMonth,false,1,'재검토')");
 assert.equal(run("isDemoMonthClosed(hrCloseMonth)"),false);
 assert.equal(persisted().hrClosures['2026-11'].version,2);
 assert.equal(persisted().logs[0].action,'근태 월 재개');
 assert.equal(run("db.role='staff';hrVisibleIds().join(',')"),'staff');
});

test('demo finance totals only confirmed entries; page and settlement require permission and reject duplicate/invalid dates',()=>{
 const {run,elements,persisted}=demo();
 assert.equal(run("canFinance()"),false);
 assert.equal(run("demoFinanceRows('2026-12').length"),2);
 assert.equal(run("financeTotals(demoFinanceRows('2026-12')).income"),300000n);
 assert.equal(run("financeTotals(demoFinanceRows('2026-12')).expense"),180000n);
 assert.equal(run("demoFinanceRows('2026-11').length"),0);
 assert.equal(run("demoFinanceRows('2026-12','경로식당').length"),0);
 run("db.docs.push({id:'new',title:'테스트 결의서',type:'지출결의',amount:'1e3',status:'approved',stage:2,line:['manager','director'],project:'지역돌봄',fund:'보조금',account:'사업비 / 운영용품비',author:'staff',date:'2026-12-21'});settleDemo('new','2026-12-22','권한 없음')");
 assert.equal(run("Boolean(db.docs.at(-1).settlement)"),false);
 run("db.role='finance';go('financeReport')");
 assert.match(elements['#app'].innerHTML,/사업·재원·과목별 집계/);
 assert.match(elements['#app'].innerHTML,/실제 통장/);
 run("settleDemo('new','2026-12-20','잘못된 날짜');settleDemo('new','2026-12-23','미래 날짜')");
 assert.equal(run("Boolean(db.docs.at(-1).settlement)"),false);
 run("settleDemo('new','2026-12-22','지급')");
 assert.equal(persisted().docs.at(-1).settlement.by,'finance');
 assert.equal(run("financeTotals(demoFinanceRows('2026-12')).expense"),181000n);
 assert.equal(run("groupFinanceRows(demoFinanceRows('2026-12'),['project','fund','account']).find(r=>r.expense>0n).count"),2);
 run("settleDemo('new','2026-12-22','중복 지급')");
 assert.equal(persisted().docs.at(-1).settlement.note,'지급');
 assert.equal(persisted().logs.filter(x=>x.action==='지급 확인').length,1);
 run("download=(_name,content)=>globalThis.csvText=content;csv('test.csv',[[' =1+1',-1000n]])");
 assert.equal(run("csvText.includes(\"' =1+1\") && csvText.includes('\"-1000\"')"),true);
 run("db.role='staff';go('home')");
 assert.doesNotMatch(elements['#app'].innerHTML,/go\('financeReport'\)/);
});
