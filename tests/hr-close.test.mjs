import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {processOffice} from '../lib/office.mjs';
test('monthly closure guards every HR write, reopen is versioned, tenant independent',async()=>{
 const sql=new DatabaseSync(':memory:');
 for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+f,'utf8'));
 const db={prepare(s){return {bind(...a){return {first:async()=>sql.prepare(s).get(...a),all:async()=>({results:sql.prepare(s).all(...a)}),run:()=>({meta:sql.prepare(s).run(...a)})}}}},async batch(stmts){sql.exec('BEGIN');try{const r=stmts.map(s=>s.run());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
 for(const org of ['a','b']){
  sql.prepare('INSERT INTO organizations VALUES(?,?,?)').run(org,org,'2024');
  for(const [id,role] of [['boss','admin'],['worker','staff']])sql.prepare('INSERT INTO members VALUES(?,?,?,?,?)').run(org,id,id+'@test.local',id,role)
 }
 const call=async (id,body,status=200,org='a')=>{const r=await processOffice(new Request('https://test.local/api/office?org='+org,{method:'POST',headers:{origin:'https://test.local','content-type':'application/json'},body:JSON.stringify(body)}),db,{id,email:id+'@test.local',name:id});const d=await r.json();assert.equal(r.status,status,JSON.stringify(d));return d};
 const close={action:'hr_month_close',month:'2024-01',version:0,reason:'월 점검 완료'};
 sql.exec("INSERT INTO attendance VALUES('a','worker','2024-01-05','2024-01-05T00:00:00Z',NULL)");
 await call('worker',close,403);await call('boss',close,409);
 sql.exec("UPDATE attendance SET check_out='2024-01-05T08:00:00Z'");
 const result=await call('boss',close);assert.equal(result.closure.status,'closed');
 await call('boss',close,409);
 assert.equal((await call('worker',{action:'hr_month_summary',month:'2024-01'})).closure.reason,undefined);
 assert.throws(()=>sql.exec("UPDATE attendance SET check_out=NULL WHERE org_id='a'"),/HR_MONTH_CLOSED/);
 assert.throws(()=>sql.exec("INSERT INTO attendance VALUES('a','worker','2024-01-06','2024-01-06T00:00:00Z',NULL)"),/HR_MONTH_CLOSED/);
 assert.doesNotThrow(()=>sql.exec("INSERT INTO attendance VALUES('b','worker','2024-01-06','2024-01-06T00:00:00Z',NULL)"));
 await call('worker',{action:'hr_correction',workDate:'2024-01-05',start:'09:00',end:'18:00',reason:'변경',approvers:['boss']},409);
 assert.equal(sql.prepare("SELECT count(*) n FROM documents WHERE org_id='a'").get().n,0);
 await call('boss',{...close,action:'hr_month_reopen',version:0},409);
 await call('boss',{...close,action:'hr_month_reopen',version:1});
 const {id}=await call('worker',{action:'hr_correction',workDate:'2024-01-05',start:'09:00',end:'18:00',reason:'변경',approvers:['boss']},201);
 await call('boss',{...close,version:2},409);
 await call('boss',{action:'approve',id,version:1});
 await call('boss',{...close,version:2},409);
 await call('boss',{action:'hr_correction_apply',id});
 await call('boss',{...close,version:2});
 assert.throws(()=>sql.prepare("UPDATE documents SET status='pending' WHERE id=?").run(id),/HR_MONTH_CLOSED/);
 assert.equal(sql.prepare("SELECT count(*) n FROM audit WHERE action='근태 월 마감'").get().n,2);
});
