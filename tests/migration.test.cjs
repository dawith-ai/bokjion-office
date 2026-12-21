const {readFileSync}=require('node:fs'), vm=require('node:vm'),assert=require('node:assert/strict');
let context=vm.createContext({console,TextDecoder,Blob,Response,DecompressionStream,structuredClone,Date,db:{projects:[],docs:[]},users:{},today:()=>'2026-12-21'});
vm.runInContext(readFileSync('public/demo/migration.js','utf8'),context);
function check(expression){assert.equal(vm.runInContext(expression,context),true,expression)}
check('JSON.stringify(migCsv("사번,성명\\r\\n001,\\\"김,복지\\\""))===JSON.stringify([["사번","성명"],["001","김,복지"]])');
check('migCsv("사번\\t성명\\n001\\t김복지")[1][0]==="001"');
check('migDate("2026-02-30")==="" && migDate("2026.12.2")==="2026-12-02"');
check('migMonth("2026년 12월")==="2026-12" && migMonth("202613")===""');
check('migNumber("1,234원",true)===1234 && Number.isNaN(migNumber("-5",true))');
check('mig.type="projects";mig.sheets=[{rows:[["프로그램명","예산액","지출액"],["돌봄","12000","4000"]]}];migAutoMap();migPlan().valid.length===1');
check('db.projects=[{name:"돌봄"}];migPlan().errors.length===1');
check('db.projects=[];mig.sheets[0].rows.push(["돌봄","1000","2000"]);migPlan().errors.length===1');
check('mig.type="members";mig.sheets=[{rows:[["직원번호","이름","소속","직급","잔여연차"],["001","김복지","복지팀","팀원","8.5"]]}];migAutoMap();migPlan().valid[0].data.leave===8.5');
console.log('PASS: CSV/TSV, date/month/amount parsing, column matching, duplicate checks, employee leave');
