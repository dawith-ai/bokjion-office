import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { processOffice } from '../lib/office.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';
const c=vm.createContext({TextEncoder,TextDecoder,CompressionStream,DecompressionStream});
for(const f of ['zip-lite','xml-lite','hwpx-lite'])vm.runInContext(fs.readFileSync('public/office/'+f+'.js','utf8'),c);
const {ZipLite,XmlLite,HwpxLite}=vm.runInContext('({ZipLite,XmlLite,HwpxLite})',c);
const text=b=>new TextDecoder().decode(b);
const doc=(bodyHtml,more={})=>({title:'사업 <결과> & 보고',kind:'사업 결과보고',orgName:'다온복지관',registrationNumber:'다온-2026-0012',authorName:'김복지',createdAt:'2026-12-23T16:30:00Z',statusLabel:'결재 완료',approvers:[{name:'이팀장',state:'승인'},{name:'최관장',state:'대기'}],attachments:['보고서.pdf','사진 1.jpg'],bodyHtml,...more});
const parts=async d=>{const files=await ZipLite.read(await HwpxLite.fromDocument(d));return {files,section:XmlLite.parse(text(files.get('Contents/section0.xml'))),header:XmlLite.parse(text(files.get('Contents/header.xml')))}};
const merged='<table><thead><tr><th colspan="2">구분</th><th>1분기</th></tr></thead><tbody><tr><td rowspan="2">인원</td><td>남</td><td style="text-align:right">1,200</td></tr><tr><td>여</td><td>2,100</td></tr><tr><td>합계</td><td colspan="2">3,300<br>(누계)</td></tr></tbody></table>';
const wrapSection=body=>`<hs:sec xmlns:hs="s" xmlns:hp="p">${body}</hs:sec>`;
const foreign=(body,more=[])=>ZipLite.write([{name:'mimetype',data:'application/hwp+zip',store:true},...more,...(Array.isArray(body)?body:[body]).map((b,i)=>({name:`Contents/section${i}.xml`,data:wrapSection(b)}))]);

test('hwpx package follows the entry order and every reference and count resolves',async()=>{
 const bytes=await HwpxLite.fromDocument(doc('<h2>개요</h2><p><strong>굵게</strong><em>기울임</em><u>밑줄</u><s>취소</s><span style="font-size:20px;font-weight:700">큰 글자</span></p>'+merged));
 assert.equal(Buffer.from(bytes.subarray(30,57)).toString(),'mimetypeapplication/hwp+zip');
 const {files,section,header}=await parts(doc('<h2>개요</h2><p><strong>굵게</strong><em>기울임</em><u>밑줄</u><s>취소</s><span style="font-size:20px;font-weight:700">큰 글자</span></p>'+merged));
 assert.deepEqual([...files.keys()],['mimetype','version.xml','META-INF/container.xml','META-INF/manifest.xml','META-INF/container.rdf','Contents/content.hpf','Contents/header.xml','Contents/section0.xml','settings.xml','Preview/PrvText.txt']);
 for(const [name,data] of files)if(/\.(xml|hpf|rdf)$/.test(name))XmlLite.parse(text(data));
 // 매니페스트·컨테이너가 가리키는 파일이 모두 있어야 한다.
 const hpf=XmlLite.parse(text(files.get('Contents/content.hpf'))),items=XmlLite.find(hpf,'item');
 for(const i of items)assert.ok(files.has(i.attrs.href),i.attrs.href);
 for(const r of XmlLite.find(hpf,'itemref'))assert.ok(items.some(i=>i.attrs.id===r.attrs.idref));
 for(const r of XmlLite.find(XmlLite.parse(text(files.get('META-INF/container.xml'))),'rootfile'))assert.ok(files.has(r.attrs['full-path']));
 // itemCnt와 0..n / 1..n 번호, 본문이 쓰는 번호의 존재
 const ids=(tag,from=0)=>{const list=XmlLite.find(header,tag);assert.deepEqual(list.map(x=>x.attrs.id),list.map((_,i)=>String(i+from)),tag);return new Set(list.map(x=>x.attrs.id))};
 const chars=ids('charPr'),paras=ids('paraPr'),fills=ids('borderFill',1),styles=ids('style');
 for(const list of ['fontfaces','borderFills','charProperties','tabProperties','paraProperties','styles']){const n=XmlLite.find(header,list)[0];assert.equal(Number(n.attrs.itemCnt),n.children.length,list)}
 for(const r of XmlLite.find(section,'run'))assert.ok(chars.has(r.attrs.charPrIDRef));
 const all=XmlLite.find(section,'p');
 for(const p of all)assert.ok(paras.has(p.attrs.paraPrIDRef)&&styles.has(p.attrs.styleIDRef));
 assert.equal(new Set(all.map(p=>p.attrs.id)).size,all.length);
 for(const t of XmlLite.find(section,'tc'))assert.ok(fills.has(t.attrs.borderFillIDRef));
 const size=XmlLite.find(section,'pagePr')[0];
 assert.deepEqual([size.attrs.width,size.attrs.height,XmlLite.find(size,'margin')[0].attrs.left],['59528','84188','8504']);
 // 글자 모양: 0~3 고정, 나머지는 필요할 때 생긴다.
 const shape=t=>{const run=XmlLite.find(section,'run').find(r=>XmlLite.text(r)===t),p=XmlLite.find(header,'charPr')[run.attrs.charPrIDRef],one=n=>XmlLite.find(p,n)[0];return [p.attrs.height,!!one('bold'),!!one('italic'),one('underline').attrs.type,one('strikeout').attrs.shape].join()};
 assert.equal(shape('사업 <결과> & 보고'),'1600,true,false,NONE,NONE');assert.equal(shape('개요'),'1200,true,false,NONE,NONE');
 assert.equal(shape('굵게'),'1000,true,false,NONE,NONE');assert.equal(shape('기울임'),'1000,false,true,NONE,NONE');
 assert.equal(shape('밑줄'),'1000,false,false,BOTTOM,NONE');assert.equal(shape('취소'),'1000,false,false,NONE,SOLID');assert.equal(shape('큰 글자'),'1500,true,false,NONE,NONE');
});

test('hwpx tables are complete grids even for ragged or fully covered HTML rows',async()=>{
 const odd='<table><tbody><tr><td rowspan="3">가</td><td rowspan="2">나</td></tr><tr></tr><tr><td colspan="3">다</td></tr><tr><td>라</td></tr></tbody></table>';
 for(const html of [merged,odd,'<table><tbody><tr><td><table><tbody><tr><td>안쪽</td></tr></tbody></table></td></tr></tbody></table>']){
  const {section}=await parts(doc(html));
  for(const t of XmlLite.find(section,'tbl')){
   const rows=t.children.filter(x=>x.name==='tr'),seen=new Set();let area=0;
   assert.equal(rows.length,Number(t.attrs.rowCnt));
   rows.forEach((r,y)=>{assert.ok(r.children.length);for(const cell of r.children){
    const at=cell.children.find(x=>x.name==='cellAddr').attrs,span=cell.children.find(x=>x.name==='cellSpan').attrs;
    assert.equal(Number(at.rowAddr),y);assert.ok(XmlLite.find(cell,'p').length);
    for(let i=0;i<span.rowSpan;i++)for(let j=0;j<span.colSpan;j++){const key=(y+i)+','+(+at.colAddr+j);assert.ok(!seen.has(key),key);seen.add(key);area++;assert.ok(y+i<t.attrs.rowCnt&&+at.colAddr+j<t.attrs.colCnt)}
   }});
   assert.equal(area,t.attrs.rowCnt*t.attrs.colCnt);
  }
 }
});

test('hwpx round trip preserves body text, order, lists, page breaks and merged tables',async()=>{
 const body='<p>첫 줄&nbsp;&quot;A&amp;B&quot; &lt;tag&gt;<br>둘째 줄</p><p style="text-align:center">가운데</p><ul><li>하나<ul><li>안쪽</li></ul></li></ul><ol><li>일</li><li><p>이</p></li></ol><p><br></p>'+merged+'<hr><div data-page-break="true"><br></div><div>다음 쪽</div>';
 const {html,warnings}=await HwpxLite.toHtml(await HwpxLite.fromDocument(doc(body)));
 assert.equal(warnings.length,0);
 assert.ok(html.startsWith('<p>사업 &lt;결과&gt; &amp; 보고</p><table><tbody><tr><td><p>이팀장</p></td><td><p>최관장</p></td></tr><tr><td><p>승인</p></td><td><p>대기</p></td></tr></tbody></table><table>'));
 assert.match(html,/<p>작성일<\/p><\/td><td><p>2026-12-24<\/p>/);
 assert.ok(html.endsWith('<p>첫 줄 &quot;A&amp;B&quot; &lt;tag&gt;<br>둘째 줄</p><p>가운데</p><p>· 하나</p><p>    · 안쪽</p><p>1. 일</p><p>2. 이</p><p><br></p>'
  +'<table><tbody><tr><td colspan="2"><p>구분</p></td><td><p>1분기</p></td></tr><tr><td rowspan="2"><p>인원</p></td><td><p>남</p></td><td><p>1,200</p></td></tr><tr><td><p>여</p></td><td><p>2,100</p></td></tr><tr><td><p>합계</p></td><td colspan="2"><p>3,300<br>(누계)</p></td></tr></tbody></table>'
  +'<p>'+'─'.repeat(40)+'</p><p>다음 쪽</p><p>붙임: 보고서.pdf, 사진 1.jpg</p>'),html);
 const {section}=await parts(doc(body));
 assert.deepEqual([...section.children.filter(p=>p.attrs.pageBreak==='1').map(XmlLite.text)],['다음 쪽']);
 // 편집기 이전의 일반 텍스트 본문은 줄바꿈을 문단으로 살린다.
 const old=await HwpxLite.toHtml(await HwpxLite.fromDocument(doc('<div class="doc-plain">첫 줄\n\n셋째 줄</div>',{approvers:[],attachments:[]})));
 assert.ok(old.html.endsWith('</table><p>첫 줄</p><p><br></p><p>셋째 줄</p>'));
});

test('hwpx import reads files from other writers and reports what it skipped',async()=>{
 const cell=(t,span='')=>`<hp:tc><hp:subList><hp:p><hp:run><hp:t>${t}</hp:t></hp:run></hp:p></hp:subList><hp:cellSpan ${span}/></hp:tc>`;
 const header={name:'Contents/header.xml',data:'<h:head xmlns:h="h"><h:paraPr id="0"><h:heading type="NONE"/></h:paraPr><h:paraPr id="7"><h:heading type="NUMBER"/></h:paraPr></h:head>'};
 const first=`<hp:p><hp:run><hp:secPr/><hp:ctrl><hp:header><hp:subList><hp:p><hp:run><hp:t>머리말</hp:t></hp:run></hp:p></hp:subList></hp:header></hp:ctrl><hp:t>앞<hp:tab/>글<hp:lineBreak/>&lt;script&gt;</hp:t></hp:run><hp:run><hp:t>이어짐</hp:t><hp:tbl><hp:tr>${cell('가','colSpan="30" rowSpan="1"')}</hp:tr></hp:tbl><hp:t>뒤</hp:t><hp:pic><hp:t>숨은 글</hp:t></hp:pic></hp:run><hp:linesegarray/></hp:p><hp:p paraPrIDRef="7"><hp:run><hp:t>번호 문단</hp:t></hp:run></hp:p>`;
 const body=Array(11).fill('<hp:p/>');body[0]=first;body[2]='<hp:p><hp:run><hp:t>둘</hp:t></hp:run></hp:p>';body[10]='<hp:p><hp:run><hp:t>열</hp:t></hp:run></hp:p>';
 const {html,warnings}=await HwpxLite.toHtml(await foreign(body,[header]));
 assert.equal(html,'<p>앞 글<br>&lt;script&gt;이어짐</p><table><tbody><tr><td colspan="12"><p>가</p></td></tr></tbody></table><p>뒤</p><p>번호 문단</p><p><br></p><p>둘</p>'+'<p><br></p>'.repeat(7)+'<p>열</p>');
 assert.equal(warnings[0],'그림·도형 1개는 가져오지 않았습니다.');
 assert.match(warnings[1],/머리말.*1개/);assert.match(warnings[2],/자동 번호.*1개/);
});

test('hwpx import explains hwp, encrypted, oversized and damaged files',async()=>{
 await assert.rejects(HwpxLite.toHtml(Uint8Array.of(0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1)),/^Error: hwp 파일은 한글에서 "다른 이름으로 저장 → HWPX"로 저장한 뒤 가져오세요\.$/);
 await assert.rejects(HwpxLite.toHtml(await foreign('<hp:p/>',[{name:'META-INF/manifest.xml',data:'<m:manifest xmlns:m="m"><m:file-entry><m:encryption-data/></m:file-entry></m:manifest>'}])),/암호/);
 const long=n=>foreign(`<hp:p><hp:run><hp:t>${'가'.repeat(n)}</hp:t></hp:run></hp:p>`);
 assert.equal((await HwpxLite.toHtml(await long(19986))).html.length,19993); // + 'DWDOC1:' = 20,000
 await assert.rejects(HwpxLite.toHtml(await long(19987)),/^Error: 본문이 20,000자를 넘습니다\. 문서를 나누어 가져오세요\.$/);
 await assert.rejects(HwpxLite.toHtml(await ZipLite.write([{name:'mimetype',data:'x'}])),/본문을 찾지 못했습니다/);
 await assert.rejects(HwpxLite.toHtml(new Uint8Array(50)),e=>e.code==='ZIP_INVALID');
});

test('exported hwpx passes the attachment validator',async t=>{
 const sqlite=openDatabase(':memory:');t.after(()=>sqlite.close());
 const db=officeAdapter(sqlite),origin='https://test.local',endpoint=origin+'/api/office',user={id:'admin',email:'admin@test.local',name:'admin'};
 const post=async(org,body)=>{const r=await processOffice(new Request(endpoint+(org?'?org='+org:''),{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)}),db,user),j=await r.json();assert.ok(r.ok,JSON.stringify(j));return j};
 const org=(await post('',{action:'create_org',name:'다온',memberName:'관리자'})).id;
 const draft=(await post(org,{action:'create_draft',kind:'일반 기안',title:'기안',body:'본문',approvers:[]})).id;
 const res=await processOffice(new Request(endpoint+'?'+new URLSearchParams({org,attachment:'upload',document:draft,filename:'결과 보고.hwpx'}),{method:'POST',headers:{origin,'content-type':'application/octet-stream'},body:await HwpxLite.fromDocument(doc(merged))}),db,user);
 assert.equal(res.status,201,await res.text());
});
