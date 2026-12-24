// ZIP 읽기·쓰기 (라이브러리 없음). XLSX·HWPX 꾸러미용이라 method 0/8, 단일 디스크, Zip64 미지원.
const ZipLite=(()=>{
  const fixedDate=0x0021; // 1980-01-01 00:00:00 — 같은 입력이면 같은 바이트가 나온다.
  const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n});
  const fail=(code,message)=>{throw Object.assign(new Error(message),{code})};
  const broken=()=>fail('ZIP_INVALID','압축 파일이 손상되었거나 올바른 형식이 아닙니다.');
  // vm·iframe처럼 realm이 달라도 동작하도록 instanceof를 쓰지 않는다.
  const bytesOf=x=>ArrayBuffer.isView(x)?new Uint8Array(x.buffer,x.byteOffset,x.byteLength):new Uint8Array(x);
  function crc32(bytes){let c=0xffffffff;for(let i=0;i<bytes.length;i++)c=crcTable[(c^bytes[i])&255]^(c>>>8);return (c^0xffffffff)>>>0}

  // limit을 넘으면 즉시 멈춘다. 중앙 디렉터리의 크기를 속인 압축 폭탄을 막는다.
  async function pump(bytes,stream,limit=Infinity){
    const writer=stream.writable.getWriter(),reader=stream.readable.getReader(),chunks=[];let total=0;
    const written=writer.write(bytes).then(()=>writer.close());written.catch(()=>{});
    for(;;){
      const {value,done}=await reader.read();if(done)break;
      total+=value.length;if(total>limit){reader.cancel().catch(()=>{});return null}
      chunks.push(value);
    }
    await written;
    const out=new Uint8Array(total);let at=0;for(const c of chunks){out.set(c,at);at+=c.length}
    return out;
  }

  function safeName(name){
    return name&&!/[\\\x00-\x1f]/.test(name)&&!name.startsWith('/')&&!/^[a-z]:/i.test(name)&&!name.split('/').includes('..');
  }

  async function read(buf,{filter,maxEntries=2000,maxTotalBytes=33554432}={}){
    const u=bytesOf(buf),v=new DataView(u.buffer,u.byteOffset,u.byteLength),files=new Map();
    let end=u.length-22;const min=Math.max(0,end-65535);
    while(end>=min&&!(v.getUint32(end,true)===0x06054b50&&end+22+v.getUint16(end+20,true)===u.length))end--;
    if(end<min||end<0)broken();
    const count=v.getUint16(end+10,true),size=v.getUint32(end+12,true);let pos=v.getUint32(end+16,true);
    if(count===0xffff||size===0xffffffff||pos===0xffffffff||(end>=20&&v.getUint32(end-20,true)===0x07064b50))fail('ZIP_INVALID','Zip64 형식은 지원하지 않습니다.');
    if(v.getUint16(end+4,true)||v.getUint16(end+6,true)||v.getUint16(end+8,true)!==count||pos+size>end)broken();
    if(count>maxEntries)fail('ZIP_TOO_LARGE','압축 파일 안의 항목이 너무 많습니다.');
    const stop=pos+size,seen=new Set(),entries=[];let total=0;
    for(let i=0;i<count;i++){
      if(pos+46>stop||v.getUint32(pos,true)!==0x02014b50)broken();
      const flags=v.getUint16(pos+8,true),nl=v.getUint16(pos+28,true),next=pos+46+nl+v.getUint16(pos+30,true)+v.getUint16(pos+32,true);
      if(next>stop)broken();
      const name=new TextDecoder().decode(u.subarray(pos+46,pos+46+nl));
      const e={name,method:v.getUint16(pos+10,true),crc:v.getUint32(pos+16,true),packed:v.getUint32(pos+20,true),size:v.getUint32(pos+24,true),at:v.getUint32(pos+42,true)};
      pos=next;
      if(flags&0x41)fail('ZIP_ENCRYPTED','암호가 걸린 파일은 열 수 없습니다. 암호를 해제한 뒤 다시 시도해 주세요.');
      if(!safeName(name)||seen.has(name))broken();
      seen.add(name);
      if(e.packed===0xffffffff||e.size===0xffffffff||e.at===0xffffffff)fail('ZIP_INVALID','Zip64 형식은 지원하지 않습니다.');
      if(name.endsWith('/')||(filter&&!filter(name)))continue;
      if(e.method!==0&&e.method!==8)fail('ZIP_METHOD','지원하지 않는 압축 방식입니다.');
      total+=e.size;if(total>maxTotalBytes)fail('ZIP_TOO_LARGE','압축을 푼 파일이 너무 큽니다.');
      entries.push(e);
    }
    for(const e of entries){
      if(e.at+30>u.length||v.getUint32(e.at,true)!==0x04034b50)broken();
      const from=e.at+30+v.getUint16(e.at+26,true)+v.getUint16(e.at+28,true);
      if(from+e.packed>u.length)broken();
      const raw=u.subarray(from,from+e.packed);let out;
      if(e.method===0)out=raw.slice();
      else{try{out=await pump(raw,new DecompressionStream('deflate-raw'),e.size)}catch{out=null}}
      if(!out||out.length!==e.size||crc32(out)!==e.crc)broken();
      files.set(e.name,out);
    }
    return files;
  }

  async function write(entries){
    const encoder=new TextEncoder(),parts=[],central=[],seen=new Set();let offset=0,centralSize=0;
    if(entries.length>65534)fail('ZIP_TOO_LARGE','압축 파일 안의 항목이 너무 많습니다.');
    for(const {name,data,store} of entries){
      if(!safeName(name)||seen.has(name))fail('ZIP_INVALID','압축 항목 이름을 확인해 주세요: '+name);
      seen.add(name);
      const raw=typeof data==='string'?encoder.encode(data):bytesOf(data),file=encoder.encode(name);
      const method=store||!raw.length?0:8,body=method?await pump(raw,new CompressionStream('deflate-raw')):raw;
      // 로컬 헤더와 중앙 디렉터리가 공유하는 26바이트(버전~extra 길이)
      const common=new Uint8Array(26),c=new DataView(common.buffer);
      c.setUint16(0,20,true);c.setUint16(2,0x0800,true);c.setUint16(4,method,true);c.setUint16(8,fixedDate,true);
      c.setUint32(10,crc32(raw),true);c.setUint32(14,body.length,true);c.setUint32(18,raw.length,true);c.setUint16(22,file.length,true);
      const local=new Uint8Array(30+file.length);new DataView(local.buffer).setUint32(0,0x04034b50,true);local.set(common,4);local.set(file,30);
      const head=new Uint8Array(46+file.length),h=new DataView(head.buffer);
      h.setUint32(0,0x02014b50,true);h.setUint16(4,20,true);head.set(common,6);h.setUint32(42,offset,true);head.set(file,46);
      parts.push(local,body);central.push(head);offset+=local.length+body.length;centralSize+=head.length;
    }
    const tail=new Uint8Array(22),t=new DataView(tail.buffer);
    t.setUint32(0,0x06054b50,true);t.setUint16(8,entries.length,true);t.setUint16(10,entries.length,true);t.setUint32(12,centralSize,true);t.setUint32(16,offset,true);
    const out=new Uint8Array(offset+centralSize+22);let at=0;
    for(const p of [...parts,...central,tail]){out.set(p,at);at+=p.length}
    return out;
  }
  return {read,write};
})();
