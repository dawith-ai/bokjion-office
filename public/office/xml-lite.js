// 작은 XML 읽기 도구. DOM이 없는 환경에서도 같은 결과를 내고 DTD·외부 엔티티는 받지 않는다.
const XmlLite=(()=>{
  const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
  const bad=m=>{throw new Error('XML 형식이 올바르지 않습니다. ('+m+')')};
  const local=n=>n.slice(n.indexOf(':')+1);
  const maxDepth=256; // 뒤따르는 재귀 순회가 스택을 넘기지 않게 한다.
  function decode(s){
    return s.includes('&')?s.replace(/&([^;&]*;?)/g,(_,e)=>{
      const m=/^(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));$/i.exec(e);if(!m)bad('엔티티');
      if(m[3])return entities[m[3]]??bad('엔티티');
      const n=m[1]?parseInt(m[1],10):parseInt(m[2],16);
      if(!n||n>0x10ffff||(n>=0xd800&&n<=0xdfff))bad('문자 번호');
      return String.fromCodePoint(n);
    }):s;
  }
  // attrs는 접두사를 포함한 이름과 local name 두 가지로 찾을 수 있다(r:id → 'r:id', 'id').
  // 이름이 겹치면 접두사 없는 속성이 우선한다. xmlns 선언은 넣지 않는다.
  function attributes(s){
    const attrs=Object.create(null),re=/\s+([^\s=\/<>"']+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y,found=[];let at=0,m;
    while((m=re.exec(s))){found.push([m[1],decode((m[2]??m[3]).replace(/[\t\r\n]/g,' '))]);at=re.lastIndex}
    if(s.slice(at).trim())bad('속성');
    const names=new Set();
    for(const [k,v] of found){if(names.has(k))bad('중복 속성');names.add(k);if(k!=='xmlns'&&!k.startsWith('xmlns:'))attrs[k]=v}
    for(const [k,v] of found)if(k.includes(':')&&!k.startsWith('xmlns:')&&!(local(k) in attrs))attrs[local(k)]=v;
    return attrs;
  }
  function parse(text){
    const s=String(text).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'),stack=[];let root=null,i=0;
    const add=(value,raw)=>{
      if(!value)return;
      if(!stack.length){if(raw.trim())bad('루트 밖 문자');return}
      const kids=stack.at(-1).node.children;
      if(typeof kids.at(-1)==='string')kids[kids.length-1]+=value;else kids.push(value);
    };
    const until=(mark,from)=>{const end=s.indexOf(mark,from);if(end<0)bad('닫히지 않은 구간');return end};
    while(i<s.length){
      const lt=s.indexOf('<',i),stop=lt<0?s.length:lt;
      if(stop>i){const raw=s.slice(i,stop);add(decode(raw),raw)}
      if(lt<0)break;
      if(s.startsWith('<!--',lt)){i=until('-->',lt+4)+3;continue}
      if(s.startsWith('<?',lt)){i=until('?>',lt+2)+2;continue}
      if(s.startsWith('<![CDATA[',lt)){const end=until(']]>',lt+9),raw=s.slice(lt+9,end);if(!stack.length)bad('루트 밖 CDATA');add(raw,raw);i=end+3;continue}
      if(s[lt+1]==='!')bad('DTD는 허용하지 않습니다');
      if(s[lt+1]==='/'){
        const end=until('>',lt+2),open=stack.pop();
        if(!open||open.raw!==s.slice(lt+2,end).trimEnd())bad('닫는 태그');
        i=end+1;continue;
      }
      const m=/<([^\s\/<>"'=!?]+)((?:[^<>"']|"[^"]*"|'[^']*')*)>/y;m.lastIndex=lt;
      const tag=m.exec(s);if(!tag)bad('여는 태그');
      const closed=tag[2].endsWith('/'),node={name:local(tag[1]),attrs:attributes(closed?tag[2].slice(0,-1):tag[2]),children:[]};
      if(stack.length)stack.at(-1).node.children.push(node);
      else if(root)bad('루트가 둘 이상');
      else root=node;
      if(!closed){stack.push({raw:tag[1],node});if(stack.length>maxDepth)bad('중첩이 너무 깊음')}
      i=m.lastIndex;
    }
    if(stack.length||!root)bad('닫히지 않은 태그');
    return root;
  }
  function find(node,name,out=[]){
    for(const c of node.children)if(typeof c!=='string'){if(c.name===name)out.push(c);find(c,name,out)}
    return out;
  }
  const text=node=>typeof node==='string'?node:node.children.map(text).join('');
  // XML 1.0이 허용하지 않는 제어문자·짝 없는 서로게이트가 하나라도 있으면 한글과 엑셀이 파일을 열지 못한다.
  const escape=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,'')
    .replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  return {parse,find,text,escape};
})();
