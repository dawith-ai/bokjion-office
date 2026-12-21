import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processOffice } from '../lib/office.mjs';
import { MAX_ATTACHMENT_BYTES } from '../lib/document-attachments.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const endpoint = 'https://test.local/api/office';
const user = id => ({ id, email: id + '@test.local', name: id });

function zip(entries) {
  let offset=0;
  const local=[], central=[];
  for(const [name, contents] of Object.entries(entries)){
    const file = Buffer.from(name), data = Buffer.from(contents);
    // Store-only ZIP with valid local headers, central directory, and CRC.
    let crc=0xffffffff;
    for(const b of data){crc ^= b; for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
    crc=(crc ^ 0xffffffff)>>>0;
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50); l.writeUInt16LE(20,4);
    l.writeUInt32LE(crc,14); l.writeUInt32LE(data.length,18); l.writeUInt32LE(data.length,22); l.writeUInt16LE(file.length,26);
    local.push(l,file,data);
    const c=Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20,4); c.writeUInt16LE(20,6);
    c.writeUInt32LE(crc,16); c.writeUInt32LE(data.length,20); c.writeUInt32LE(data.length,24); c.writeUInt16LE(file.length,28); c.writeUInt32LE(offset,42);
    central.push(c,file); offset+=l.length+file.length+data.length;
  }
  const cd=Buffer.concat(central), end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(entries).length,8); end.writeUInt16LE(Object.keys(entries).length,10);
  end.writeUInt32LE(cd.length,12); end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,cd,end]);
}

test('attachments stay private, retain original bytes, enforce formats/limits and follow submitted visibility', async t => {
  const sqlite = openDatabase(':memory:');
  t.after(() => sqlite.close());
  const db = officeAdapter(sqlite);
  const request = (id, org, body, custom) => {
    const url = new URL(endpoint);
    if (org) url.searchParams.set('org', org);
    for (const [k,v] of Object.entries(custom?.params || {})) url.searchParams.set(k,v);
    return processOffice(new Request(url, custom?.options || (body ? {
      method: 'POST', headers:{ origin: url.origin, 'content-type':'application/json' }, body:JSON.stringify(body),
    } : {})), db, user(id));
  };
  const call = async (id,org,body,status=200) => {
    const res=await request(id,org,body);
    const json=await res.json();
    assert.equal(res.status,status,JSON.stringify(json));
    return json;
  };
  const files=(id,org,doc,action,options={},params={})=>request(id,org,null,{params:{attachment:action,document:doc,...params},options});
  const upload=(id,org,doc,filename,body,origin='https://test.local')=>files(id,org,doc,'upload',{method:'POST',headers:{'content-type':'application/octet-stream',origin},body},{filename});
  const remove=(id,org,doc,attachment)=>files(id,org,doc,'delete',{method:'POST',headers:{'content-type':'application/json',origin:'https://test.local'},body:'{}'},{id:attachment});
  const {id:org}=await call('admin','',{action:'create_org',name:'기관'},201);
  const {id:otherOrg}=await call('author','',{action:'create_org',name:'다른 기관'},201);
  for(const [id,role] of [['author','staff'],['reviewer','manager'],['peer','staff']]){
    await call('admin',org,{action:'invite',email:user(id).email,role});
    await call(id,org,{action:'join'});
  }
  const {id:doc}=await call('author',org,{action:'create_draft',title:'문서',body:'본문',approvers:['reviewer']},201);
  const pdf=new TextEncoder().encode('%PDF-1.7\n캡처 파일');
  const first=await upload('author',org,doc,'지역돌봄 (증빙).pdf',pdf);
  assert.equal(first.status,201);
  const {attachment}=await first.json();
  assert.equal(attachment.size,pdf.length);
  assert.equal(attachment.mime,'application/pdf');
  const downloaded=await files('author',org,doc,'download',{}, {id:attachment.id});
  assert.equal(downloaded.status,200);
  assert.equal(downloaded.headers.get('content-type'),'application/octet-stream');
  assert.match(downloaded.headers.get('content-disposition'),/^attachment; filename="attachment.pdf"; filename\*=UTF-8''/);
  assert.match(downloaded.headers.get('cache-control'),/no-store/);
  assert.equal(downloaded.headers.get('x-content-type-options'),'nosniff');
  assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()),pdf);
  assert.deepEqual(await (await files('author',org,doc,'list')).json(),{attachments:[attachment]});
  for(const [actor,workspace] of [['admin',org],['reviewer',org],['peer',org],['author',otherOrg]]){
    assert.equal((await files(actor,workspace,doc,'list')).status,404);
    assert.equal((await files(actor,workspace,doc,'download',{}, {id:attachment.id})).status,404);
    assert.equal((await upload(actor,workspace,doc,'누출.pdf',pdf)).status,404);
    assert.equal((await remove(actor,workspace,doc,attachment.id)).status,404);
  }
  assert.equal((await upload('author',org,doc,'script.exe','MZ')).status,415);
  assert.equal((await upload('author',org,doc,'renamed.pdf','MZ')).status,415);
  assert.equal((await upload('author',org,doc,'../escape.pdf',pdf)).status,400);
  assert.equal((await upload('author',org,doc,'other.pdf',pdf,'https://bad.local')).status,403);
  assert.equal((await upload('author',org,doc,'empty.txt','')).status,400);
  assert.equal((await upload('author',org,doc,'bin.txt',new Uint8Array([0,255]))).status,415);
  assert.equal((await upload('author',org,doc,'big.txt','a'.repeat(MAX_ATTACHMENT_BYTES+1))).status,413);
  const macroZip=zip({'[Content_Types].xml':'<Types/>','_rels/.rels':'<Relationships/>','word/document.xml':'<document/>','word/vbaProject.bin':'macro'});
  assert.equal((await upload('author',org,doc,'macro.docx',macroZip)).status,415);
  const validZip=zip({'[Content_Types].xml':'<Types/>','_rels/.rels':'<Relationships/>','word/document.xml':'<document/>'});
  const second=await upload('author',org,doc,'문서.docx',validZip);
  assert.equal(second.status,201);
  const large='a'.repeat(MAX_ATTACHMENT_BYTES);
  assert.equal((await upload('author',org,doc,'메모.txt',large)).status,201);
  assert.equal((await upload('author',org,doc,'초과.txt','data')).status,409);
  assert.equal((await remove('author',org,doc,(await second.json()).attachment.id)).status,200);
  const privateBackup=await call('admin',org,{action:'backup_export'});
  assert.deepEqual(privateBackup.attachmentManifest,[]);
  assert.equal(privateBackup.attachmentContentsIncluded,false);
  await call('author',org,{action:'submit_draft',id:doc,version:1});
  for(const actor of ['admin','reviewer','author']){
    const read=await files(actor,org,doc,'download',{}, {id:attachment.id});
    assert.equal(read.status,200); assert.deepEqual(new Uint8Array(await read.arrayBuffer()),pdf);
    assert.equal((await remove(actor,org,doc,attachment.id)).status,404);
  }
  assert.equal((await files('peer',org,doc,'list')).status,404);
  assert.equal((await upload('author',org,doc,'새.txt','new')).status,404);
  const backup=await call('admin',org,{action:'backup_export'});
  assert.ok(backup.attachmentManifest.some(x=>x.id===attachment.id && x.doc_id===doc));
  assert.ok(backup.attachmentManifest.every(x=>!Object.hasOwn(x,'content')));
  await call('reviewer',org,{action:'approve',id:doc,version:2});
  assert.equal((await files('reviewer',org,doc,'download',{}, {id:attachment.id})).status,200);
  const {id:trash}=await call('author',org,{action:'create_draft'},201);
  assert.equal((await upload('author',org,trash,'폐기.txt','trash')).status,201);
  await call('author',org,{action:'delete_draft',id:trash,version:1});
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM document_attachments WHERE doc_id=?').get(trash).n,0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM document_attachments WHERE doc_id=?').get(doc).n,2);
  const {id:race}=await call('author',org,{action:'create_draft',title:'경합',body:'본문',approvers:['reviewer']},201);
  // Delay processing the upload stream until the draft has already been submitted.
  let release;
  const stream = new ReadableStream({ start(controller) { release=()=>{controller.enqueue(new TextEncoder().encode('delayed')); controller.close()}; } });
  const delayed=files('author',org,race,'upload',{method:'POST',headers:{'content-type':'application/octet-stream',origin:'https://test.local'},body:stream,duplex:'half'},{filename:'경합.txt'});
  await new Promise(resolve=>setImmediate(resolve));
  await call('author',org,{action:'submit_draft',id:race,version:1});
  release();
  assert.equal((await delayed).status,409);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM document_attachments WHERE doc_id=?').get(race).n,0);
});
