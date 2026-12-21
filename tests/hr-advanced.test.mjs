import { DatabaseSync } from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {processOffice} from '../lib/office.mjs';

const sql=new DatabaseSync(':memory:');
for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+f,'utf8'));
const q=(statement,...params)=>()=>({meta:sql.prepare(statement).run(...params)});
const one=async(s,...args)=>sql.prepare(s).get(...args);
const all=async(s,...args)=>sql.prepare(s).all(...args);
const db={prepare(statement){
  return {bind(...params){
    const prepared=q(statement,...params);
    prepared.first=()=>one(statement,...params);
    prepared.all=async()=>({results:await all(statement,...params)});
    return prepared;
  }};
},async batch(stmts){
  sql.exec('BEGIN');
  try{const out=stmts.map(run=>run());sql.exec('COMMIT');return out}
  catch(e){sql.exec('ROLLBACK');throw e}
}};
for(const org of ['a','b']){
  q('INSERT INTO organizations VALUES(?,?,?)',org,org,'2025')();
  for(const [id,role] of [['boss','admin'],['worker','staff'],['other','manager']])
    q('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)',org,id,id+'@test.local',id,role)();
}
async function request(id,body,org='a'){
  const origin='https://test.local';
  const req=new Request(origin+'/api/office?org='+org,body?{method:'POST',
    headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)}:{});
  const res=await processOffice(req,db,{id,name:id,email:id+'@test.local'});
  return {status:res.status,data:await res.json()};
}
async function call(id,b,expected=200,org='a'){
  const res=await request(id,b,org);
  assert.equal(res.status,expected,JSON.stringify(res.data));return res.data;
}
const read=async(id='worker',org='a')=>(await call(id,null,200,org)).modules.hrAdvanced;
const approve=id=>call('boss',{action:'approve',id,version:1});
const alloc={action:'hr_allocate',year:2024,minutes:90,userId:'worker',reason:'테스트',version:0};
const leave={action:'hr_submit',type:'leave',workDate:'2024-03-04',start:'09:00',end:'10:30',
  breakMinutes:30,reason:'테스트',approvers:['boss']};
await call('worker',leave,409);
await call('other',alloc,403);
await call('boss',{...alloc,userId:'missing'},409);
await call('boss',alloc);
await call('boss',alloc,409);
await call('worker',{...leave,approvers:['worker']},400);
const attempts=await Promise.all([leave,{...leave,workDate:'2024-03-05'}].map(b=>request('worker',b)));
assert.deepEqual(attempts.map(x=>x.status).sort(),[201,409]);
assert.equal((await all('SELECT * FROM documents')).length,1);
assert.equal((await all("SELECT * FROM audit WHERE action='휴가 신청'")).length,1);
const doc=attempts.find(x=>x.status===201).data.id;
assert.equal((await read()).balances[0].pending,60);
await call('boss',{...alloc,minutes:59,version:1},409);
await call('worker',{action:'withdraw',id:doc,version:1});
assert.equal((await read()).balances[0].remaining,90);
await approve((await call('worker',leave,201)).id);
await call('boss',{...alloc,minutes:120,version:1});
await call('worker',leave,409);
await call('worker',{...leave,workDate:'2024-03-05'},201);
assert.deepEqual({...((await read()).balances[0])},{user_id:'worker',year:2024,allocated:120,version:2,approved:60,pending:60,remaining:0});
assert.deepEqual((await read('other')).balances,[]);
assert.deepEqual((await read('boss','b')).balances,[]);

const correction={...leave,action:'hr_correction',end:'18:00'};
const {id}=await call('worker',correction,201);
const apply={action:'hr_correction_apply',id};
await call('worker',correction,409);
await call('boss',apply,409);
await approve(id);
await call('other',apply,403);
await call('boss',apply,409,'b');
await call('boss',apply);
await call('boss',apply,409);
assert.equal((await one('SELECT check_in FROM attendance')).check_in,'2024-03-04T00:00:00.000Z');
assert.equal((await read()).corrections[0].applied_by,'boss');
assert.deepEqual((await read('other')).corrections,[]);
const stale=await call('worker',{...correction,end:'19:00'},201);
await approve(stale.id);
q("UPDATE attendance SET check_out='2024-03-04T09:30:00.000Z'")();
await call('boss',{...apply,id:stale.id},409);
assert.equal((await read()).corrections.find(x=>x.doc_id===stale.id).applied_at,null);
const update=await call('worker',{...correction,end:'19:00'},201);
await approve(update.id);
await call('boss',{...apply,id:update.id});
assert.equal((await one('SELECT check_out FROM attendance')).check_out,'2024-03-04T10:00:00.000Z');

for(const [n,type,status] of [[1,'overtime','approved'],[2,'report','pending'],[3,'report','approved'],[4,'report','approved']]){
  q(`INSERT INTO documents SELECT ?,org_id,author_id,title,kind,body,?,approvers,step,version,created_at,updated_at
    FROM documents WHERE id=?`,'r'+n,status,id)();
  q(`INSERT INTO hr_requests VALUES(?,'a','worker',?,?,'2024-04-01','18:00','19:00',0,60,NULL)`,'h'+n,'r'+n,type)();
}
const mode={action:'hr_mode',userId:'worker',month:'2024-04',mode:'time_off',version:0,reason:'테스트'};
await call('worker',mode,403);
await call('boss',mode,409,'b');
await call('boss',mode);
await call('boss',mode,409);
assert.deepEqual({...((await read()).monthly[0])},{user_id:'worker',month:'2024-04',reports:2,minutes:120,mode:'time_off',version:1});
assert.deepEqual((await read('other')).monthly,[]);
assert.deepEqual((await read('boss','b')).monthly,[]);
console.log('PASS: leave reservations, correction snapshot and single application, overtime reporting, HR privacy');
