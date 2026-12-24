import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const c=vm.createContext({TextEncoder,TextDecoder,CompressionStream,DecompressionStream});
for(const f of ['zip-lite','xml-lite'])vm.runInContext(fs.readFileSync('public/office/'+f+'.js','utf8'),c);
const {ZipLite,XmlLite}=vm.runInContext('({ZipLite,XmlLite})',c);
const code=x=>e=>e.code===x;
const patched=(bytes,edit)=>{const copy=Uint8Array.from(bytes);edit(copy,new DataView(copy.buffer));return copy};
const centralAt=b=>new DataView(b.buffer,b.byteOffset).getUint32(b.length-6,true);

test('zip round trip keeps names, order, empty and large files',async()=>{
 const big=Uint8Array.from({length:1048576},(_,i)=>(i*31+(i>>8))&255);
 const entries=[{name:'mimetype',data:'application/hwp+zip',store:true},{name:'문서/한글 파일.txt',data:'가나다'},{name:'빈 파일',data:''},{name:'big.bin',data:big}];
 const bytes=await ZipLite.write(entries);
 assert.match(Buffer.from(bytes.subarray(0,57)).toString('latin1'),/^PK\x03\x04.{26}mimetypeapplication\/hwp\+zip$/s);
 const files=await ZipLite.read(bytes);
 assert.deepEqual([...files.keys()],entries.map(e=>e.name));
 assert.equal(new TextDecoder().decode(files.get('문서/한글 파일.txt')),'가나다');
 assert.equal(files.get('빈 파일').length,0);
 assert.ok(Buffer.from(files.get('big.bin')).equals(Buffer.from(big)));
 assert.ok(Buffer.from(await ZipLite.write(entries)).equals(Buffer.from(bytes)),'출력은 결정적이다');
 // ArrayBuffer와 오프셋이 있는 뷰도 받는다.
 const padded=new Uint8Array(bytes.length+7);padded.set(bytes,7);
 assert.equal((await ZipLite.read(padded.subarray(7))).size,4);
 assert.equal((await ZipLite.read(padded.buffer.slice(7),{filter:n=>n==='mimetype'})).size,1);
});

test('zip rejects damaged, encrypted, oversized and unsafe packages',async()=>{
 const bytes=await ZipLite.write([{name:'aa/b.txt',data:'x'.repeat(5000)},{name:'s.txt',data:'plain',store:true}]);
 const at=centralAt(bytes);
 await assert.rejects(ZipLite.read(new Uint8Array(100)),code('ZIP_INVALID'));
 await assert.rejects(ZipLite.read(new Uint8Array(0)),code('ZIP_INVALID'));
 await assert.rejects(ZipLite.read(bytes.slice(0,-5)),code('ZIP_INVALID'));
 await assert.rejects(ZipLite.read(patched(bytes,b=>{b[at-1]^=1})),code('ZIP_INVALID'),'CRC');
 await assert.rejects(ZipLite.read(patched(bytes,b=>{b[45]^=0xff})),code('ZIP_INVALID'),'압축 데이터');
 await assert.rejects(ZipLite.read(patched(bytes,(b,v)=>v.setUint32(at+24,10,true))),code('ZIP_INVALID'),'속인 크기');
 await assert.rejects(ZipLite.read(patched(bytes,(b,v)=>v.setUint16(at+8,0x0801,true))),code('ZIP_ENCRYPTED'));
 await assert.rejects(ZipLite.read(patched(bytes,(b,v)=>v.setUint16(at+10,12,true))),code('ZIP_METHOD'));
 await assert.rejects(ZipLite.read(patched(bytes,(b,v)=>v.setUint32(at+24,0xffffffff,true))),code('ZIP_INVALID'),'Zip64');
 for(const name of ['../b.txt','/a/b.txt','a\\/b.txt'])await assert.rejects(ZipLite.read(patched(bytes,b=>b.set(new TextEncoder().encode(name),at+46))),code('ZIP_INVALID'),name);
 await assert.rejects(ZipLite.read(bytes,{maxTotalBytes:4999}),code('ZIP_TOO_LARGE'));
 await assert.rejects(ZipLite.read(bytes,{maxEntries:1}),code('ZIP_TOO_LARGE'));
 await assert.rejects(ZipLite.write([{name:'../x',data:''}]),code('ZIP_INVALID'));
});

test('xml reader resolves local names and entities, refuses DTDs and broken markup',()=>{
 const root=XmlLite.parse('\uFEFF<?xml version="1.0"?><!-- c --><a:r xmlns:a="u" id="1" a:id="2" r:key=\'x &amp; "y"\'><b>가&lt;&#48;&#x41;</b><![CDATA[<raw>&amp;]]><a:b/></a:r>');
 assert.equal(root.name,'r');
 assert.deepEqual({...root.attrs},{id:'1','a:id':'2','r:key':'x & "y"',key:'x & "y"'});
 assert.equal(XmlLite.find(root,'b').length,2);
 assert.equal(XmlLite.text(root),'가<0A<raw>&amp;');
 for(const bad of ['<!DOCTYPE a><a/>','<a><!ENTITY x "y"></a>','<a>&nbsp;</a>','<a>&#0;</a>','<a & b</a>','<a><b></a></b>','<a>','<a/><b/>','<a/>글','','<a x="1" x="2"/>','<a x=1/>','<a>'.repeat(300)+'</a>'.repeat(300)])assert.throws(()=>XmlLite.parse(bad),/XML/,bad.slice(0,30));
 assert.equal(XmlLite.escape('<a b="c">&\'\x00\x0b\ud800😀'),'&lt;a b=&quot;c&quot;&gt;&amp;&#39;😀');
});
