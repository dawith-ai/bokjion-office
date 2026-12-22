import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context=vm.createContext({document:{addEventListener(){}},Date,JSON});
vm.runInContext(fs.readFileSync('public/office/hr-advanced.js','utf8'),context);
const fields=vm.runInContext('hrSummaryFields.map(([key])=>key)',context);
const base=Object.fromEntries(fields.map(key=>[key,0]));
const rows=[
 {...base,name:' =HYPERLINK("https://example.invalid","클릭")',review_required:true,mode:'review'},
 {...base,name:'김복지, "동료"',recorded_days:1,complete_days:1,elapsed_minutes:501,review_required:false},
 {...base,name:'\t악성',review_required:false}
];
context.snapshot={month:'2024-03',generated_at:'2024-04-01T00:00:00.000Z',rows};
const output=vm.runInContext('hrSummaryCsv(snapshot)',context);
assert.equal(output.charCodeAt(0),0xFEFF);
assert.ok(output.includes('"조회 월","조회 시각(UTC)","직원","현재 부서","출퇴근 기록 일수"'));
assert.ok(output.includes('"\' =HYPERLINK(""https://example.invalid"",""클릭"")"'));
assert.ok(output.includes('"김복지, ""동료"""'));
assert.ok(output.includes('"\'\t악성"'));
assert.ok(output.includes('"501"'));
assert.ok(output.includes('"개별 검토","확인 필요"'));
assert.ok(output.includes('"미지정","현재 확인 항목 없음"'));
assert.ok(output.includes('"미지정","자료 없음"'));
console.log('PASS: month snapshot CSV UTF-8 BOM, formula injection neutralization, quotes and reconciliation flags');
