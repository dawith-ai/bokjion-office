import { DatabaseSync } from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {processOffice} from '../lib/office.mjs';
const sqlite=new DatabaseSync(':memory:');
for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')))sqlite.exec(readFileSync('drizzle/'+f,'utf8'));
const db={prepare(sql){let args=[];return {bind(...x){args=x;return this},async first(){return sqlite.prepare(sql).get(...args)||null},async all(){return {results:sqlite.prepare(sql).all(...args)}},run(){return {meta:{changes:sqlite.prepare(sql).run(...args).changes}}}}},async batch(stmts){sqlite.exec('BEGIN');try{const out=stmts.map(s=>s.run());sqlite.exec('COMMIT');return out}catch(e){sqlite.exec('ROLLBACK');throw e}}};
const u=id=>({id,email:id+'@test.com',name:id});
async function request(id,org,b){
  return processOffice(new Request('https://test.local/api/office?org='+org,b?{
    method:'POST',headers:{origin:'https://test.local','content-type':'application/json'},body:JSON.stringify(b)
  }:{}),db,u(id));
}
async function call(id,org,b,status=200){
  const r=await request(id,org,b), d=await r.json();
  assert.equal(r.status,status,JSON.stringify({b,d}));
  return d;
}
async function race(b,expected){
  const responses=await Promise.all([request('fin',org,b),request('fin',org,b)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[expected,409]);
  return responses.find(r=>r.ok).json();
}
const {id:org}=await call('owner','',{action:'create_org',name:'회계'},201);
const {id:other}=await call('other','',{action:'create_org',name:'타 기관'},201);
for(const [id,role] of [['fin','finance'],['review','manager'],['staff','staff']]){
  await call('owner',org,{action:'invite',role,email:u(id).email});
  await call(id,org,{action:'join'});
}
const {id:projectId}=await call('owner',org,{action:'project_create',year:2024,code:'S',name:'급식',owner:'staff'},201);
const {id:lineId}=await call('fin',org,{action:'budget_create',projectId,account:'재료비',fund:'보조금',amount:10000},201);
const proposal={action:'expense_submit',lineId,amount:3000,expenseDate:'2024-02-29',title:'재료',reason:'급식',approvers:['review']};
const {id:proposalId}=await call('staff',org,proposal,201);
const expenseId=(await call('fin',org)).modules.expenses[0].id;
const resolve={action:'expense_resolve',expenseId,party:'거래처',amount:99999,account:'변조',approvers:['review']};
const approve=id=>call('review',org,{action:'approve',id,version:1});
await call('fin',org,resolve,409);
await approve(proposalId);
await call('fin',org,{action:'expense_pay',id:expenseId},409);
await call('other',other,resolve,400);
await call('staff',org,resolve,403);
await call('fin',org,{...resolve,approvers:['fin']},400);
await call('fin',org,{...resolve,party:'거래처\n예정일: 2024-04-01\n금액: 9원'},400);
await call('fin',org,{action:'budget_create',projectId,account:'재료비\n금액: 9원',fund:'보조금',amount:1},400);
const rejected=await race(resolve,201);
await call('review',org,{action:'reject',id:rejected.id,version:1,note:'재검토'});
const {id:resolutionId}=await race(resolve,201);
const pay={action:'expense_pay',id:expenseId,resolutionId,settlementDate:'2024-03-01'};
await call('fin',org,pay,409);
await approve(resolutionId);
await call('review',org,pay,403);
await call('fin',org,{...pay,resolutionId:rejected.id},409);
await call('fin',org,{...pay,id:'wrong'},409);
await call('fin',org,{...pay,settlementDate:'2024-02-30'},400);
await call('fin',org,{...pay,settlementDate:'2023-02-01'},409);
await call('fin',org,{...pay,settlementDate:'2100-01-01'},400);
await call('other',other,pay,409);
assert.equal((await call('fin',org)).modules.budgets[0].reserved,3000);
await race(pay,200);
await call('fin',org,resolve,409);
const income={action:'income_resolve',projectId,account:'후원금 수입',fund:'후원금',title:'후원',party:'납입처',
  receiptRef:'2024-001',plannedDate:'2024-04-01',reason:'후원',amount:'5000',approvers:['review']};
await call('staff',org,income,403);
await call('fin',org,{...income,amount:'0'},400);
await call('fin',org,{...income,plannedDate:'2023-02-01'},400);
const {id}=await race(income,201);
const receive={action:'income_receive',resolutionId:id,settlementDate:'2024-04-01'};
await call('fin',org,receive,409);
await approve(id);
await call('fin',org,{...receive,resolutionId},409);
await call('review',org,receive,403);
await race(receive,200);
await call('fin',org,income,409);
assert.deepEqual((await call('review',org)).modules.accounting,[]);
assert.deepEqual((await call('other',other)).modules.accounting,[]);
const {modules,audit}=await call('owner',org);
assert.equal(modules.budgets[0].spent,3000);
assert.equal(modules.budgets[0].reserved,0);
assert.equal(audit.filter(x=>x.action.endsWith('분개')).length,2);
assert.deepEqual(modules.accounting.filter(x=>x.entry_date).sort((a,b)=>a.entry_date.localeCompare(b.entry_date))
  .map(x=>[x.debit,x.credit,x.amount,x.actor_id]),[['재료비','보통예금',3000,'fin'],['보통예금','후원금 수입',5000,'fin']]);
// Legacy paid proposals have no resolution or journal and must stay paid.
const legacy=await call('staff',org,proposal,201);
await approve(legacy.id);
sqlite.prepare("UPDATE expenses SET paid_at='2024-03-01',paid_by='owner' WHERE doc_id=?").run(legacy.id);
const legacyId=sqlite.prepare('SELECT id FROM expenses WHERE doc_id=?').get(legacy.id).id;
await call('fin',org,{...resolve,expenseId:legacyId},409);
await call('fin',org,{...pay,id:legacyId},409);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM journal').get().n,2);
assert.equal((await call('owner',org)).modules.budgets[0].spent,6000);
console.log('PASS: resolution approval, tenant and role gates, journal pairs, races, legacy payments');

// Smoke-test the table calculations against real API rows with no browser dependency.
const {runInNewContext}=await import('node:vm');
const box={querySelector(){return {remove(){}}},querySelectorAll(){return []}};
const scripts=['org-settings','attach','leave','modules','approval-lines','delegations','accounting','ledgers','treasury'].map(x=>readFileSync('public/office/'+x+'.js','utf8')).join('\n');
runInNewContext(scripts+`
  fiscalYear=accYear=2024;accOrg=org;accFrom='2024-04-01';renderAccounting(box);`,{
  box,org,tab:'accounting',document:{addEventListener(){}},main:{querySelector(){return null}},data:await call('owner',org),
  roles:{},statuses:{},esc:String,name:String
});
assert.match(box.innerHTML,/<strong>5,000원<\/strong>/);
assert.doesNotMatch(box.innerHTML,/<strong>3,000원<\/strong>/);
assert.match(box.innerHTML,/income_resolve/);
console.log('PASS: journal year and date filters');

// Fiscal period reports use posted journals, not the 200-document window.
const report={action:'accounting_report',year:2024,month:0,projectId};
const annual=await call('fin',org,report);
assert.equal(annual.total.income,'5000');
assert.equal(annual.total.expense,'3000');
assert.equal(annual.total.net,'2000');
assert.equal(annual.total.debit,'8000');
assert.equal(annual.total.credit,'8000');
assert.equal(annual.months.length,12);
assert.equal(annual.legacy.amount,'3000');
assert.equal(annual.legacy.count,1);
assert.equal(annual.ledger.length,2);
assert.match(annual.ledger[0].registration_number,/^\d{4}-\d{6}$/);
assert.deepEqual(annual.groups.map(g=>g.count),[1,1]);
const bank=annual.accounts.find(x=>x.account==='보통예금');
assert.deepEqual(bank,{account:'보통예금',debit:'5000',credit:'3000',netDebit:'2000'});
const feb=await call('owner',org,{...report,month:2});
assert.equal(feb.end,'2024-02-29');
assert.equal(feb.total.count,0);
assert.equal(feb.legacy.count,0);
const april=await call('owner',org,{...report,month:4});
assert.equal(april.total.income,'5000');
assert.equal(april.total.expense,'0');
assert.equal(april.months.length,1);
await call('review',org,report,403);
await call('staff',org,report,403);
await call('other',other,report,404);
assert.equal((await call('other',other,{...report,projectId:''})).total.count,0);
await call('owner',org,{...report,month:13},400);
await call('owner',org,{...report,year:'2024'},400);
await call('owner',org,{...report,month:1.5},400);
await call('owner',org,{...report,year:2025},404);
assert.match(box.innerHTML,/수입·지출 보고서/);
assert.match(box.innerHTML,/data-acc-report-result/);

const bulkProject=(await call('owner',org,{action:'project_create',year:2024,code:'BULK',name:'많은 기록',owner:'staff'},201)).id;
const foreignProject=(await call('other',other,{action:'project_create',year:2024,code:'FOR',name:'다른 기관',owner:'other'},201)).id;
function insertJournal(o,p,i,actor){
  const doc='bulk-'+o+'-'+i, receipt='r-'+i, t='2024-04-30T14:00:00.000Z';
  sqlite.prepare('INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(doc,o,actor,'=1+1','수입 결의','원본','approved','["review"]',1,1,t,t);
  sqlite.prepare('INSERT INTO resolutions(doc_id,org_id,project_id,expense_id,receipt_ref,planned_date,party,account,fund,amount) VALUES(?,?,?,?,?,?,?,?,?,?)').run(doc,o,p,null,receipt,'2024-04-30','거래처','수입','재원',999999999999);
  sqlite.prepare('INSERT INTO journal(doc_id,org_id,expense_id,receipt_ref,entry_date,debit,credit,amount,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(doc,o,null,receipt,'2024-04-30','보통예금','수입',999999999999,actor,t);
}
for(let i=0;i<205;i++)insertJournal(org,bulkProject,i,'fin');
insertJournal(other,foreignProject,0,'other');
const bulk=await call('fin',org,{...report,projectId:bulkProject,month:4});
assert.equal(bulk.ledger.length,205);
assert.equal(bulk.total.income,'204999999999795');
assert.equal(bulk.groups[0].income,bulk.total.income);
assert.equal(bulk.months[0].income,bulk.total.income);
assert.equal((await call('fin',org,{...report,projectId:'',month:4})).total.count,206);
assert.equal((await call('other',other,{...report,projectId:''})).total.count,1);
const csv=runInNewContext(scripts+'\naccReportCsv(snapshot,"ledger")',{
 snapshot:bulk,data:{},document:{addEventListener(){}}
});
assert.equal(csv.charCodeAt(0),0xfeff);
assert.equal(csv.split('\r\n').length,206);
assert.match(csv,/"'=1\+1"/);
assert.match(csv,/"999999999999"/);
const rendered={innerHTML:'',querySelectorAll(){return []}};
runInNewContext(scripts+'\naccReportSnapshots.set(target,{snapshot,page:0});accRenderReport(target)',{
 snapshot:bulk,target:rendered,document:{addEventListener(){}},esc:String,date:String,data:{documents:[]}
});
assert.match(rendered.innerHTML,/1–100 \/ 205건/);
assert.match(rendered.innerHTML,/data-acc-report-page="1"/);
console.log('PASS: exact fiscal period reports, project and role scope, legacy exclusions, 205 journals, grouped/account totals and CSV');
