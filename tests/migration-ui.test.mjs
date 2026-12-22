import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
test('institution migration CSV/TSV inputs and validation',()=>{
 const c=vm.createContext({document:{addEventListener(){}}});
 for(const s of ['csv','migration'])vm.runInContext(fs.readFileSync('public/office/'+s+'.js','utf8'),c);
 const parse=(input,type='projects')=>{Object.assign(c,{input,type});return JSON.parse(vm.runInContext('JSON.stringify(parseMigrationRows(input,type,"default"))',c))};
 assert.deepEqual(parse('사업코드,사업명\nA,"사업, 이름"'),[{code:'A',name:'사업, 이름',ownerId:'default'}]);
 assert.equal(parse('사업코드\t사업명\t담당자ID\nA\t사업\tu1')[0].ownerId,'u1');
 assert.throws(()=>parse('사업코드,사업코드\nA,B'),/중복/);
 const h=vm.runInContext('migrationHeaders.metrics.join(",")',c);
 const row=['A','연인원','명',...Array(12).fill(25),...Array(12).fill(3)];
 assert.deepEqual(parse(h+'\n'+row.join(','),'metrics')[0].actual,Array(12).fill(3));
 row[4]='';assert.throws(()=>parse(h+'\n'+row.join(','),'metrics'),/정수/);
 assert.throws(()=>parse('사업코드,사업명\n'+Array(51).fill('A,B').join('\n')),/50/);
});
