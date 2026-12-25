import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const c=vm.createContext({TextEncoder,TextDecoder,CompressionStream,DecompressionStream});
for(const f of ['zip-lite','xml-lite','xlsx-lite'])vm.runInContext(fs.readFileSync('public/office/'+f+'.js','utf8'),c);
const {ZipLite,XlsxLite}=vm.runInContext('({ZipLite,XlsxLite})',c);
const plain=x=>JSON.parse(JSON.stringify(x));
const ns='xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const fixture=(sheetData,{pr='',extra=[]}={})=>ZipLite.write([
 {name:'xl/workbook.xml',data:`<workbook ${ns}><workbookPr ${pr}/><sheets><sheet name="명단" sheetId="1" r:id="rId1"/><sheet name="숨김" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>`},
 {name:'xl/_rels/workbook.xml.rels',data:`<Relationships><Relationship Id="rId1" Type="${type}worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${type}worksheet" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${type}styles" Target="styles.xml"/><Relationship Id="rId4" Type="${type}sharedStrings" Target="sharedStrings.xml"/></Relationships>`},
 {name:'xl/worksheets/sheet1.xml',data:`<worksheet ${ns}><sheetData>${sheetData}</sheetData></worksheet>`},
 {name:'xl/worksheets/sheet2.xml',data:`<worksheet ${ns}><sheetData><row><c><v>7</v></c></row></sheetData></worksheet>`},...extra]);

test('xlsx round trip keeps text, numbers and sheet names',async()=>{
 const bytes=await XlsxLite.write([{name:'직원/명단[1]',rows:[['이름','수량'],[' 홍 & <길동> ',12.5],['=1+1',null,'끝\n둘째'],[],['00123',-3]],widths:[20,10]},{name:'직원_명단_1_',rows:[['x']]},{name:'가'.repeat(40),rows:[]}]);
 assert.deepEqual(plain(await XlsxLite.read(bytes)),[
  {name:'직원_명단_1_',rows:[['이름','수량'],[' 홍 & <길동> ','12.5'],['=1+1','','끝\n둘째'],[],['00123','-3']]},
  {name:'직원_명단_1__2',rows:[['x']]},{name:'가'.repeat(31),rows:[]}]);
 const sheet=new TextDecoder().decode((await ZipLite.read(bytes)).get('xl/worksheets/sheet1.xml'));
 assert.match(sheet,/<c r="A1" s="1" t="inlineStr">/);assert.match(sheet,/<c r="B2"><v>12.5<\/v><\/c>/);assert.doesNotMatch(sheet,/<f>/);
});

test('xlsx reads shared strings, dates, booleans and hidden sheets like Excel saves them',async()=>{
 const styles={name:'xl/styles.xml',data:`<styleSheet ${ns}><numFmts><numFmt numFmtId="176" formatCode="yyyy&quot;년&quot; m&quot;월&quot; d&quot;일&quot;"/><numFmt numFmtId="177" formatCode="[Red]#,##0&quot;day&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="176"/><xf numFmtId="177"/><xf numFmtId="20"/></cellXfs></styleSheet>`};
 const strings={name:'xl/sharedStrings.xml',data:`<sst ${ns}><si><t>성명</t></si><si><r><t>홍</t></r><r><t>길동</t></r><rPh><t>ホン</t></rPh></si></sst>`};
 const rows=`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>
 <row r="3"><c r="A3" s="1"><v>46380</v></c><c r="B3" s="2"><v>46380.75</v></c><c r="C3" s="3"><v>46380</v></c><c r="D3" t="b"><v>1</v></c><c r="E3" t="str"><f>A1</f><v>계산</v></c><c r="F3" t="inlineStr"><is><t>직접</t></is></c><c r="G3"><v>1.1000000000000001</v></c><c r="H3" s="4"><v>0.375</v></c><c r="I3" s="1"/></row>`;
 assert.deepEqual(plain(await XlsxLite.read(await fixture(rows,{extra:[styles,strings]}))),[
  {name:'명단',rows:[['성명','','홍길동'],[],['2026-12-24','2026-12-24','46380','TRUE','계산','직접','1.1','09:00']]},{name:'숨김',rows:[['7']]}]);
});

test('xlsx limits rows and columns and refuses unsupported books',async()=>{
 const row=(r,ref='A')=>`<row r="${r}"><c r="${ref}${r}"><v>1</v></c></row>`;
 assert.equal((await XlsxLite.read(await fixture(row(5000))))[0].rows.length,5000);
 await assert.rejects(XlsxLite.read(await fixture(row(5001))),/5,000행/);
 assert.equal((await XlsxLite.read(await fixture(row(1)+'<row r="9000"><c r="A9000" s="0"/></row>')))[0].rows.length,1);
 await assert.rejects(XlsxLite.read(await fixture(row(1,'GS'))),/200열/);
 await assert.rejects(XlsxLite.read(await fixture(row(1),{pr:'date1904="1"'})),/^Error: 1904 날짜 체계 엑셀은 CSV로 저장한 후 가져오세요\.$/);
 await assert.rejects(XlsxLite.read(await ZipLite.write([{name:'a.txt',data:'x'}])),/XLSX/);
});
test('xlsx reports vertical merges only',async()=>{
 const book=await ZipLite.read(await fixture('<row r="1"><c r="A1"><v>1</v></c></row><row r="3"><c r="B3"><v>2</v></c></row>'));
 const files=[...book].map(([name,data])=>({name,data:name.endsWith('sheet1.xml')?new TextDecoder().decode(data).replace('</sheetData>','</sheetData><mergeCells count="3"><mergeCell ref="A1:A3"/><mergeCell ref="B1:D1"/><mergeCell ref="AA2:AB1048576"/></mergeCells>'):data}));
 assert.deepEqual(plain(await XlsxLite.read(await ZipLite.write(files)))[0].merges,[[0,0,2],[26,1,2]]);
});
