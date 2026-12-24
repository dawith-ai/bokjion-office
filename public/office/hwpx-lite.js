// HWPX(OWPML, KS X 6101) 문서 쓰기·읽기. ZipLite, XmlLite가 먼저 있어야 하고 DOM은 쓰지 않는다.
//
// 구조의 근거
// - 요소 순서·필수 속성: OWPML 2024 스키마(head, paragraph, core, section).
// - 실제 파일 모양: 한컴오피스 한글(Windows)이 저장한 빈 문서와 3×3 병합 표
//   (github.com/airmang/python-hwpx, tests/fixtures/hancom_saved). 글꼴 7종 언어 구분,
//   paraPr 안의 hp:switch, compatibleDocument, container.rdf는 스키마가 아니라 이 파일을 따른다.
// - hp:linesegarray(줄 배치 캐시)는 쓰지 않는다. 스키마상 선택 요소이고, 없으면 한글이 열 때 다시 계산한다.
//   실제 배치와 다른 값을 넣으면 글자가 겹치거나 변조 문서로 경고될 수 있다.
// - 파일 버전은 5.1.0 / XML 1.2로 적는다. 이 문서가 쓰는 기능은 모두 1.2에 있어 구버전 한글도 대상이 된다.
const HwpxLite=(()=>{
  const esc=s=>XmlLite.escape(s);
  const xmlHead='<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>';
  const hancom='http://www.hancom.co.kr/hwpml/';
  const ns=Object.entries({ha:hancom+'2011/app',hp:hancom+'2011/paragraph',hp10:hancom+'2016/paragraph',hs:hancom+'2011/section',hc:hancom+'2011/core',hh:hancom+'2011/head',hhs:hancom+'2011/history',hm:hancom+'2011/master-page',hpf:'http://www.hancom.co.kr/schema/2011/hpf',dc:'http://purl.org/dc/elements/1.1/',opf:'http://www.idpf.org/2007/opf/',ooxmlchart:hancom+'2016/ooxmlchart',hwpunitchar:hancom+'2016/HwpUnitChar',epub:'http://www.idpf.org/2007/ops',config:'urn:oasis:names:tc:opendocument:xmlns:config:1.0'}).map(([k,v])=>' xmlns:'+k+'="'+v+'"').join('');
  // 단위 HWPUNIT = 1/7200인치. 글자 크기는 1/100pt.
  const page={width:59528,height:84188,side:8504,top:5669,bottom:4252,edge:4252};
  const bodyWidth=page.width-page.side*2; // 42520
  const cellMargin={side:510,top:141};
  const aligns={left:0,center:1,right:2,justify:3};
  const langs=['hangul','latin','hanja','japanese','other','symbol','user'];
  const BR=Symbol('br');

  // ---- header.xml ----
  function charPr({size,b,i,u,s},id){
    const all=(tag,v)=>'<hh:'+tag+langs.map(l=>' '+l+'="'+v+'"').join('')+'/>';
    return '<hh:charPr id="'+id+'" height="'+size+'" textColor="#000000" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1">'
      +all('fontRef',0)+all('ratio',100)+all('spacing',0)+all('relSz',100)+all('offset',0)+(i?'<hh:italic/>':'')+(b?'<hh:bold/>':'')
      +'<hh:underline type="'+(u?'BOTTOM':'NONE')+'" shape="SOLID" color="#000000"/><hh:strikeout shape="'+(s?'SOLID':'NONE')+'" color="#000000"/><hh:outline type="NONE"/><hh:shadow type="NONE" color="#C0C0C0" offsetX="10" offsetY="10"/></hh:charPr>';
  }
  function paraPr(horizontal,id){
    const spacing='<hh:margin>'+['intent','left','right','prev','next'].map(k=>'<hc:'+k+' value="0" unit="HWPUNIT"/>').join('')+'</hh:margin><hh:lineSpacing type="PERCENT" value="160" unit="HWPUNIT"/>';
    return '<hh:paraPr id="'+id+'" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="1" suppressLineNumbers="0" checked="0"><hh:align horizontal="'+horizontal+'" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/><hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="KEEP_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/><hh:autoSpacing eAsianEng="0" eAsianNum="0"/>'
      +'<hp:switch><hp:case hp:required-namespace="'+hancom+'2016/HwpUnitChar">'+spacing+'</hp:case><hp:default>'+spacing+'</hp:default></hp:switch><hh:border borderFillIDRef="1" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>';
  }
  function borderFill(type,width,id){
    return '<hh:borderFill id="'+id+'" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"><hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>'
      +['left','right','top','bottom'].map(k=>'<hh:'+k+'Border type="'+type+'" width="'+width+'" color="#000000"/>').join('')+'<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/></hh:borderFill>';
  }
  function headerXml(chars){
    const list=(tag,items)=>'<hh:'+tag+' itemCnt="'+items.length+'">'+items.join('')+'</hh:'+tag+'>';
    return xmlHead+'<hh:head'+ns+' version="1.2" secCnt="1"><hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/><hh:refList>'
      +list('fontfaces',langs.map(l=>'<hh:fontface lang="'+l.toUpperCase()+'" fontCnt="1"><hh:font id="0" face="함초롬바탕" type="TTF" isEmbedded="0"><hh:typeInfo familyType="FCAT_GOTHIC" weight="6" proportion="4" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"/></hh:font></hh:fontface>'))
      +list('borderFills',[borderFill('NONE','0.1 mm',1),borderFill('SOLID','0.12 mm',2)])
      +list('charProperties',chars.map(charPr))
      +list('tabProperties',['<hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/>'])
      +list('paraProperties',['LEFT','CENTER','RIGHT','JUSTIFY'].map(paraPr))
      +list('styles',['<hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/>'])
      +'</hh:refList><hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument><hh:docOption><hh:linkinfo path="" pageInherit="0" footnoteInherit="0"/></hh:docOption><hh:trackchageConfig flags="56"/></hh:head>';
  }

  // ---- section0.xml ----
  function sectionPr(){
    const note=(tag,line,between,place)=>'<hp:'+tag+'><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="'+line+'" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="'+between+'" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="'+place+'" beneathText="0"/></hp:'+tag+'>';
    return '<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0"><hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/><hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/><hp:lineNumberShape restartType="0" countBy="0" distance="0" startNumber="0"/>'
      +'<hp:pagePr landscape="WIDELY" width="'+page.width+'" height="'+page.height+'" gutterType="LEFT_ONLY"><hp:margin header="'+page.edge+'" footer="'+page.edge+'" gutter="0" left="'+page.side+'" right="'+page.side+'" top="'+page.top+'" bottom="'+page.bottom+'"/></hp:pagePr>'
      +note('footNotePr',-1,283,'EACH_COLUMN')+note('endNotePr',-4,0,'END_OF_DOCUMENT')
      +['BOTH','EVEN','ODD'].map(t=>'<hp:pageBorderFill type="'+t+'" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>').join('')
      +'</hp:secPr><hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl>';
  }

  function builder(){
    const base={size:1000,b:false,i:false,u:false,s:false};
    const chars=[base,{...base,b:true},{...base,size:1600,b:true},{...base,size:1200,b:true}];
    const same=(x,y)=>x.size===y.size&&!x.b===!y.b&&!x.i===!y.i&&!x.u===!y.u&&!x.s===!y.s;
    let ids=0,tables=0;
    const charId=f=>{const at=chars.findIndex(c=>same(c,f));return at<0?chars.push({size:f.size,b:f.b,i:f.i,u:f.u,s:f.s})-1:at};
    const wrap=(inner,align=0,pageBreak=false)=>'<hp:p id="'+(++ids)+'" paraPrIDRef="'+align+'" styleIDRef="0" pageBreak="'+(pageBreak?1:0)+'" columnBreak="0" merged="0">'+inner+'</hp:p>';
    // runs: [{fmt, parts:[문자열|BR]}]. 높이는 셀 크기 초기값으로만 쓰는 어림값이며 한글이 다시 계산한다.
    function para(runs,{align=0,pageBreak=false,lead='',width=bodyWidth}={}){
      let xml='',text='',line=0,size=0,lines=1;
      for(const r of runs){
        xml+='<hp:run charPrIDRef="'+charId(r.fmt)+'"><hp:t>'+r.parts.map(p=>p===BR?'<hp:lineBreak/>':esc(p.replace(/\u00a0/g,' '))).join('')+'</hp:t></hp:run>';
        size=Math.max(size,r.fmt.size);
        for(const p of r.parts){
          if(p===BR){text+='\n';line=0;lines++;continue}
          text+=p;
          for(const c of p){const w=c.codePointAt(0)>=0x1100?r.fmt.size:r.fmt.size*.55;if(line+w>width&&line){lines++;line=0}line+=w}
        }
      }
      return {xml:wrap((lead?'<hp:run charPrIDRef="0">'+lead+'</hp:run>':'')+(xml||(lead?'':'<hp:run charPrIDRef="0"/>')),align,pageBreak),text,height:Math.round(lines*(size||1000)*1.6)};
    }
    const plain=(text,fmt=base,opt)=>para(text===''?[]:[{fmt,parts:[String(text)]}],opt);

    // cells: [{row,col,rs,cs,render(width)→[{xml,height,text}]}], edges: 열 경계(0…전체 폭)
    function table(cells,rowCount,edges,{align=0,pageBreak=false,inline=false}={}){
      const heights=Array(rowCount).fill(1282),id=++tables;
      for(const c of cells){
        const blocks=c.render(edges[c.col+c.cs]-edges[c.col]-cellMargin.side*2);
        c.xml=blocks.map(b=>b.xml).join('');c.text=blocks.map(b=>b.text).join('\n');
        c.need=blocks.reduce((n,b)=>n+b.height,0)+cellMargin.top*2;
      }
      const sum=c=>heights.slice(c.row,c.row+c.rs).reduce((a,b)=>a+b,0);
      for(const c of [...cells].sort((a,b)=>a.rs-b.rs)){const lack=c.need-sum(c);if(lack>0)heights[c.row+c.rs-1]+=lack}
      const margin='left="'+cellMargin.side+'" right="'+cellMargin.side+'" top="'+cellMargin.top+'" bottom="'+cellMargin.top+'"/>',total=heights.reduce((a,b)=>a+b,0);
      const tc=c=>'<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="2"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">'+c.xml+'</hp:subList><hp:cellAddr colAddr="'+c.col+'" rowAddr="'+c.row+'"/><hp:cellSpan colSpan="'+c.cs+'" rowSpan="'+c.rs+'"/><hp:cellSz width="'+(edges[c.col+c.cs]-edges[c.col])+'" height="'+sum(c)+'"/><hp:cellMargin '+margin+'</hp:tc>';
      const rows=heights.map((_,r)=>cells.filter(c=>c.row===r).sort((a,b)=>a.col-b.col));
      // 글자처럼 취급한 표는 쪽 경계에서 나뉘지 않으므로 본문 표는 자리 차지(treatAsChar=0)로 둔다.
      const xml='<hp:run charPrIDRef="0"><hp:tbl id="'+(1000000000+id)+'" zOrder="'+(id-1)+'" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="1" rowCnt="'+rowCount+'" colCnt="'+(edges.length-1)+'" cellSpacing="0" borderFillIDRef="2" noAdjust="0"><hp:sz width="'+edges.at(-1)+'" widthRelTo="ABSOLUTE" height="'+total+'" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="'+(inline?1:0)+'" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="0" right="0" top="141" bottom="'+(inline?141:850)+'"/><hp:inMargin '+margin
        +rows.map(row=>'<hp:tr>'+row.map(tc).join('')+'</hp:tr>').join('')+'</hp:tbl><hp:t/></hp:run>';
      return {xml:wrap(xml,align,pageBreak),height:total+(inline?600:1600),text:rows.map(row=>row.map(c=>c.text).join('\t')).join('\n')};
    }
    return {chars,base,para,plain,table};
  }
  const evenly=(n,total)=>Array.from({length:n+1},(_,i)=>Math.round(total*i/n));

  // ---- HTML → 문단·표 ----
  function parseHtml(html){
    return XmlLite.parse('<body>'+String(html||'').replace(/<(br|hr)\b([^>]*?)\s*\/?>/gi,'<$1$2/>').replace(/&nbsp;/g,'&#160;')+'</body>');
  }
  function styled(node,st){
    const css=node.attrs.style||'',next={...st},pick=re=>re.exec(css)?.[1];
    switch(node.name.toLowerCase()){
      case 'strong':case 'b':case 'th':next.b=true;break;
      case 'em':case 'i':next.i=true;break;
      case 'u':next.u=true;break;
      case 's':next.s=true;break;
      case 'h2':case 'h3':next.size=1200;next.b=true;break;
    }
    if(/font-weight:\s*(?:bold|[6-9]00)/.test(css))next.b=true;
    if(/font-style:\s*italic/.test(css))next.i=true;
    if(/text-decoration:[^;]*underline/.test(css))next.u=true;
    if(/text-decoration:[^;]*line-through/.test(css))next.s=true;
    const px=Number(pick(/font-size:\s*(\d+)px/));if(px>=8&&px<=72)next.size=px*75; // 96dpi 기준 1px = 0.75pt
    const align=aligns[pick(/text-align:\s*(left|center|right|justify)/)];if(align!==undefined)next.align=align;
    return next;
  }
  // 표를 빈칸·겹침 없는 격자로 정리한다. 한글은 격자가 맞지 않는 표를 손상으로 본다.
  function gridOf(node,st){
    const rows=[];
    (function collect(n,s){for(const c of n.children)if(typeof c!=='string'){const k=c.name.toLowerCase();if(k==='tr')rows.push([c,styled(c,s)]);else if(k==='thead'||k==='tbody')collect(c,styled(c,s))}})(node,st);
    const used=rows.map(()=>[]),cells=[];
    rows.forEach(([row,rowStyle],r)=>{
      let col=0;
      for(const c of row.children){
        if(typeof c==='string'||!/^t[dh]$/i.test(c.name))continue;
        while(used[r][col])col++;
        const span=k=>Math.min(12,Math.max(1,parseInt(c.attrs[k],10)||1)),rs=Math.min(span('rowspan'),rows.length-r);
        let cs=1;const want=span('colspan');while(cs<want&&!used[r][col+cs])cs++;
        for(let y=r;y<r+rs;y++)for(let x=col;x<col+cs;x++)used[y][x]=true;
        cells.push({row:r,col,rs,cs,node:c,st:styled(c,rowStyle)});col+=cs;
      }
    });
    const cols=Math.max(0,...used.map(x=>x.length));if(!cols)return null;
    for(let r=0;r<rows.length;r++)for(let c=0;c<cols;c++)if(!used[r][c])cells.push({row:r,col:c,rs:1,cs:1,node:null,st});
    // 위 행의 세로 병합에 완전히 가려진 행은 셀이 없어 유효하지 않다. 지우고 병합 수를 줄인다.
    let count=rows.length;
    for(let r=count-1;r>=0;r--)if(!cells.some(c=>c.row===r)){count--;for(const c of cells){if(c.row>r)c.row--;else if(c.row+c.rs>r)c.rs--}}
    return {cells,rows:count,cols};
  }
  function convert(doc,nodes,start,width,nested=false){
    const out=[];let cur=null,prefix='',pageBreak=false;
    const take=()=>{const p=pageBreak&&!nested;pageBreak=false;return p};
    const open=st=>{
      if(!cur){cur={align:st.align,runs:[]};if(prefix){const p=prefix;prefix='';push(p,st)}}
      return cur;
    };
    function push(part,st){
      const p=open(st),last=p.runs.at(-1);
      if(last&&['size','b','i','u','s'].every(k=>last.fmt[k]===st[k]))last.parts.push(part);else p.runs.push({fmt:st,parts:[part]});
    }
    function flush(){
      if(!cur)return;
      // 문단 끝의 <br> 하나는 화면에서도 줄을 만들지 않는다.
      const last=cur.runs.at(-1),end=last.parts.length-1;
      if(last.parts[end]===BR)last.parts.pop();else last.parts[end]=last.parts[end].replace(/ +$/,'');
      const runs=cur.runs.map(r=>({fmt:r.fmt,parts:r.parts.filter(p=>p!=='')})).filter(r=>r.parts.length);
      out.push(doc.para(runs,{align:cur.align,pageBreak:take(),width}));cur=null;
    }
    const finish=st=>{if(prefix)open(st);flush()};
    function walk(node,st,depth){
      if(typeof node==='string'){
        if(st.pre){node.split('\n').forEach((line,i)=>{if(i){open(st);if(!cur.runs.length)push('',st);flush()}if(line)push(line.replace(/\t/g,'    '),st)});return}
        let text=node.replace(/[ \t\r\n\f]+/g,' ');
        const before=cur?.runs.at(-1)?.parts.at(-1);
        if(!cur||before===BR||(typeof before==='string'&&before.endsWith(' ')))text=text.replace(/^ /,'');
        if(text)push(text,st);
        return;
      }
      const name=node.name.toLowerCase(),next=styled(node,st),children=(s=next,d=depth)=>{for(const c of node.children)walk(c,s,d)};
      if(name==='br'){push(BR,next);return}
      if(name==='hr'){finish(st);out.push(doc.plain('─'.repeat(Math.max(1,Math.min(40,Math.floor(width/1000)))),doc.base,{pageBreak:take(),width}));return}
      if(name==='div'&&node.attrs['data-page-break']==='true'){finish(st);pageBreak=true;return}
      if(name==='table'){
        finish(st);const grid=gridOf(node,next);if(!grid)return;
        for(const c of grid.cells)c.render=w=>{const inner=Math.max(w,500),blocks=convert(doc,c.node?c.node.children:[],c.st,inner,true);return blocks.length?blocks:[doc.plain('',doc.base,{width:inner})]};
        out.push(doc.table(grid.cells,grid.rows,evenly(grid.cols,width),{pageBreak:take(),inline:nested}));return;
      }
      if(name==='ul'||name==='ol'){
        finish(st);let n=0;
        for(const c of node.children){
          if(typeof c==='string'||c.name.toLowerCase()!=='li'){walk(c,next,depth+1);continue}
          finish(st);prefix='\u00a0'.repeat(depth*4)+(name==='ol'?(++n)+'. ':'· ');
          const li=styled(c,next);for(const k of c.children)walk(k,li,depth+1);
          finish(li);
        }
        return;
      }
      if(['p','div','h2','h3','li'].includes(name)){
        flush();children({...next,pre:next.pre||node.attrs.class==='doc-plain'});flush();return;
      }
      children();
    }
    for(const n of nodes)walk(n,start,0);
    finish(start);
    return out;
  }

  function dayOf(value){
    const d=new Date(value??NaN);if(Number.isNaN(+d))return String(value??'');
    return new Date(+d+9*3600000).toISOString().slice(0,10); // 한국 시간 날짜
  }
  async function fromDocument(doc){
    const b=builder(),bold=b.chars[1],title=String(doc.title??''),blocks=[];
    const cell=(row,col,text,fmt,align)=>({row,col,rs:1,cs:1,render:width=>[b.plain(String(text??''),fmt,{align,width})]});
    blocks.push(b.para(title?[{fmt:b.chars[2],parts:[title]}]:[],{align:1,lead:sectionPr()}));
    const approvers=doc.approvers||[];
    if(approvers.length){
      const n=approvers.length,width=Math.min(7000,Math.floor(bodyWidth/n))*n;
      blocks.push(b.table(approvers.flatMap((a,i)=>[cell(0,i,a.name,bold,1),cell(1,i,a.state,b.base,1)]),2,evenly(n,width),{align:2,inline:true}));
    }
    const info=[['문서번호',doc.registrationNumber],['기안자',doc.authorName],['작성일',dayOf(doc.createdAt)],['상태',doc.statusLabel]];
    blocks.push(b.table(info.flatMap(([k,v],r)=>[cell(r,0,k,bold,1),cell(r,1,v,b.base,0)]),info.length,[0,8504,bodyWidth]));
    blocks.push(...convert(b,parseHtml(doc.bodyHtml).children,{...b.base,align:0},bodyWidth));
    if(doc.attachments?.length)blocks.push(b.plain('붙임: '+doc.attachments.join(', ')));

    const created=new Date(doc.createdAt??NaN),stamp=Number.isNaN(+created)?'':created.toISOString().replace(/\.\d+Z$/,'Z');
    const meta=(name,value)=>'<opf:meta name="'+name+'" content="text"'+(value?'>'+esc(value)+'</opf:meta>':'/>');
    const item=(id,href)=>'<opf:item id="'+id+'" href="'+href+'" media-type="application/xml"/>';
    const pkg=hancom+'2016/meta/pkg#',part=(file,type)=>'<rdf:Description rdf:about=""><ns0:hasPart xmlns:ns0="'+pkg+'" rdf:resource="'+file+'"/></rdf:Description><rdf:Description rdf:about="'+file+'"><rdf:type rdf:resource="'+pkg+type+'"/></rdf:Description>';
    return ZipLite.write([
      {name:'mimetype',data:'application/hwp+zip',store:true},
      // tagetApplication은 한글이 실제로 쓰는 철자다.
      {name:'version.xml',data:xmlHead+'<hv:HCFVersion xmlns:hv="'+hancom+'2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="1" os="1" xmlVersion="1.2" application="Hancom Office Hangul" appVersion="11, 0, 0, 3524 WIN32LEWindows_8"/>'},
      {name:'META-INF/container.xml',data:xmlHead+'<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/><ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/><ocf:rootfile full-path="META-INF/container.rdf" media-type="application/rdf+xml"/></ocf:rootfiles></ocf:container>'},
      {name:'META-INF/manifest.xml',data:xmlHead+'<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>'},
      {name:'META-INF/container.rdf',data:xmlHead+'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+part('Contents/header.xml','HeaderFile')+part('Contents/section0.xml','SectionFile')+'<rdf:Description rdf:about=""><rdf:type rdf:resource="'+pkg+'Document"/></rdf:Description></rdf:RDF>'},
      {name:'Contents/content.hpf',data:xmlHead+'<opf:package'+ns+' version="" unique-identifier="" id=""><opf:metadata>'+(title?'<opf:title>'+esc(title)+'</opf:title>':'<opf:title/>')+'<opf:language>ko</opf:language>'+meta('creator',doc.authorName)+meta('subject',doc.kind)+meta('description',doc.orgName)+meta('lastsaveby',doc.authorName)+meta('CreatedDate',stamp)+meta('ModifiedDate',stamp)+meta('keyword','')+'</opf:metadata><opf:manifest>'+item('header','Contents/header.xml')+item('section0','Contents/section0.xml')+item('settings','settings.xml')+'</opf:manifest><opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>'},
      {name:'Contents/header.xml',data:headerXml(b.chars)},
      {name:'Contents/section0.xml',data:xmlHead+'<hs:sec'+ns+'>'+blocks.map(x=>x.xml).join('')+'</hs:sec>'},
      {name:'settings.xml',data:xmlHead+'<ha:HWPApplicationSetting xmlns:ha="'+hancom+'2011/app" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>'},
      {name:'Preview/PrvText.txt',data:blocks.map(x=>x.text).join('\n').replace(/\u00a0/g,' ').slice(0,1000).replace(/\n/g,'\r\n')},
    ]);
  }

  // ---- HWPX → HTML ----
  const markerLength=7; // 본문은 'DWDOC1:'을 붙여 저장하고, 편집기는 그 길이까지 20,000자로 센다.
  async function toHtml(buf){
    const bytes=ArrayBuffer.isView(buf)?new Uint8Array(buf.buffer,buf.byteOffset,buf.byteLength):new Uint8Array(buf);
    if([0xd0,0xcf,0x11,0xe0].every((x,i)=>bytes[i]===x))throw new Error('hwp 파일은 한글에서 "다른 이름으로 저장 → HWPX"로 저장한 뒤 가져오세요.');
    const utf8=b=>new TextDecoder().decode(b),manifest=(await ZipLite.read(bytes,{filter:n=>n==='META-INF/manifest.xml'})).get('META-INF/manifest.xml');
    // 한글의 문서 암호는 ZIP 암호가 아니라 manifest의 encryption-data로 표시된다.
    if(manifest&&XmlLite.find(XmlLite.parse(utf8(manifest)),'encryption-data').length)throw new Error('암호가 걸리거나 배포용으로 저장된 HWPX는 가져올 수 없습니다. 한글에서 암호를 해제한 뒤 가져오세요.');
    const number=n=>Number(/(\d+)\.xml$/.exec(n)[1]);
    const files=await ZipLite.read(bytes,{filter:n=>/^Contents\/(section\d+|header)\.xml$/i.test(n)});
    const sections=[...files].filter(([n])=>/section\d+\.xml$/i.test(n)).sort(([a],[b])=>number(a)-number(b));
    if(!sections.length)throw new Error('HWPX 본문을 찾지 못했습니다. 한글에서 HWPX로 다시 저장한 뒤 가져오세요.');
    // 자동 번호·글머리표는 문단 글자가 아니라 header.xml의 문단 모양에 있다.
    const header=files.get('Contents/header.xml'),numbered=new Set(header?XmlLite.find(XmlLite.parse(utf8(header)),'paraPr').filter(p=>XmlLite.find(p,'heading').some(h=>h.attrs.type&&h.attrs.type!=='NONE')).map(p=>p.attrs.id):[]);
    let shapes=0,notes=0,labels=0;
    const span=(n,k)=>Math.min(12,Math.max(1,parseInt(n?.attrs[k],10)||1));
    const each=(n,name)=>n?n.children.filter(c=>c.name===name):[];
    const blanks={tab:' ',nbSpace:' ',fwSpace:' ',hyphen:'-',lineBreak:'<br>'};
    const inline=t=>t.children.map(c=>typeof c==='string'?esc(c.replace(/\n/g,' ')):blanks[c.name]??'').join('');
    function paragraph(p){
      let html='',buf='';
      const flush=force=>{if(force||buf.trim())html+='<p>'+(buf||'<br>')+'</p>';buf=''};
      function item(c){
        if(typeof c==='string')return;
        switch(c.name){
          case 't':buf+=inline(c);break;
          case 'tbl':flush();html+=table(c);break;
          case 'ctrl':notes+=c.children.filter(x=>['header','footer','footNote','endNote'].includes(x.name)).length;break;
          case 'switch':each(c,'default').forEach(d=>d.children.forEach(item));break;
          case 'compose':buf+=esc(c.attrs.composeText);break;
          case 'dutmal':buf+=each(c,'mainText').map(x=>esc(XmlLite.text(x))).join('');break;
          case 'secPr':break;
          default:shapes++;
        }
      }
      each(p,'run').forEach(r=>r.children.forEach(item));
      if(numbered.has(p.attrs.paraPrIDRef)&&(html||buf.trim()))labels++;
      flush(!html);
      return html;
    }
    const list=n=>each(n,'subList').flatMap(s=>each(s,'p')).map(paragraph).join('');
    function table(t){
      const caption=each(t,'caption')[0],title=list(caption),after=['BOTTOM','RIGHT'].includes(caption?.attrs.side);
      return (after?'':title)+'<table><tbody>'+each(t,'tr').map(r=>'<tr>'+each(r,'tc').map(c=>{
        const size=each(c,'cellSpan')[0],cs=span(size,'colSpan'),rs=span(size,'rowSpan');
        return '<td'+(cs>1?' colspan="'+cs+'"':'')+(rs>1?' rowspan="'+rs+'"':'')+'>'+list(c)+'</td>';
      }).join('')+'</tr>').join('')+'</tbody></table>'+(after?title:'');
    }
    const html=sections.map(([,b])=>each(XmlLite.parse(utf8(b)),'p').map(paragraph).join('')).join('');
    if(html.length+markerLength>20000)throw new Error('본문이 20,000자를 넘습니다. 문서를 나누어 가져오세요.');
    const warnings=[];
    if(shapes)warnings.push('그림·도형 '+shapes+'개는 가져오지 않았습니다.');
    if(notes)warnings.push('머리말·꼬리말·각주 '+notes+'개는 가져오지 않았습니다.');
    if(labels)warnings.push('자동 번호·글머리표가 있는 문단 '+labels+'개는 번호 없이 가져왔습니다. 번호를 직접 입력해 주세요.');
    return {html,warnings};
  }

  function download(bytes,filename){
    const a=document.createElement('a'),url=URL.createObjectURL(new Blob([bytes],{type:'application/hwp+zip'}));
    a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return {fromDocument,toHtml,download};
})();
