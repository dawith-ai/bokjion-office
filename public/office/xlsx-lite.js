// XLSX 표 데이터 읽기·쓰기. 값만 다루며 수식은 저장된 계산 결과를 읽는다. ZipLite, XmlLite가 먼저 있어야 한다.
const XlsxLite=(()=>{
  const maxRows=5000,maxCols=200;
  const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const head='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const kids=(n,name)=>n?n.children.filter(c=>c.name===name):[];
  // 후리가나(rPh)는 셀 글자가 아니다.
  const rich=n=>n.children.map(c=>c.name==='t'?XmlLite.text(c):c.name==='r'?rich(c):'').join('');
  const pad=n=>String(n).padStart(2,'0');
  const index=letters=>[...letters].reduce((a,x)=>a*26+x.charCodeAt(0)-64,0);

  function isDate(id,code){
    if((id>=14&&id<=22)||(id>=27&&id<=36)||(id>=50&&id<=58))return true;
    return code!==undefined&&/[yd]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\.|_./g,''));
  }
  function dateText(n){
    // 0~1은 날짜가 없는 시각 값이다.
    if(n>=0&&n<1){const m=Math.round(n*1440)%1440;return pad(Math.floor(m/60))+':'+pad(m%60)}
    // 엑셀은 1900년을 윤년으로 잘못 세므로 60 이전은 하루를 더한다.
    const d=new Date(Date.UTC(1899,11,30)+(Math.floor(n)+(n<60?1:0))*86400000);
    return n<0||n>=2958466?null:d.getUTCFullYear()+'-'+pad(d.getUTCMonth()+1)+'-'+pad(d.getUTCDate());
  }

  async function read(buf){
    const files=await ZipLite.read(buf,{filter:n=>/^xl\/.*\.(xml|rels)$/i.test(n)&&!/^xl\/(drawings|charts|theme|media)\//i.test(n)});
    const xml=path=>{const b=files.get(path);return b?XmlLite.parse(new TextDecoder().decode(b)):null};
    const book=xml('xl/workbook.xml'),rels=xml('xl/_rels/workbook.xml.rels');
    if(!book||!rels)throw new Error('정상적인 XLSX 파일이 아닙니다.');
    if(['1','true'].includes(XmlLite.find(book,'workbookPr')[0]?.attrs.date1904))throw new Error('1904 날짜 체계 엑셀은 CSV로 저장한 후 가져오세요.');
    const targets=new Map(kids(rels,'Relationship').map(r=>[r.attrs.Id,{type:r.attrs.Type||'',path:(r.attrs.Target||'').startsWith('/')?r.attrs.Target.slice(1):'xl/'+(r.attrs.Target||'').replace(/^\.\//,'')}]));
    const byType=(type,fallback)=>xml([...targets.values()].find(t=>t.type.endsWith('/'+type))?.path||fallback);
    const strings=kids(byType('sharedStrings','xl/sharedStrings.xml'),'si').map(rich);
    const styles=byType('styles','xl/styles.xml');
    const codes=new Map(styles?XmlLite.find(styles,'numFmt').map(f=>[Number(f.attrs.numFmtId),f.attrs.formatCode||'']):[]);
    const dates=styles?kids(kids(styles,'cellXfs')[0],'xf').map(x=>isDate(Number(x.attrs.numFmtId||0),codes.get(Number(x.attrs.numFmtId)))):[];

    function value(c){
      const type=c.attrs.t,v=kids(c,'v')[0],raw=v?XmlLite.text(v):'';
      if(type==='inlineStr')return kids(c,'is').map(rich).join('');
      if(type==='s')return strings[Number(raw)]??'';
      if(type==='b')return raw===''?'':raw==='1'?'TRUE':'FALSE';
      if(type==='d')return raw.slice(0,10);
      if(type&&type!=='n')return raw;
      if(raw.trim()==='')return '';
      const n=Number(raw);if(!Number.isFinite(n))return raw;
      return (dates[Number(c.attrs.s||0)]&&dateText(n))||String(n);
    }
    const sheets=[];
    for(const s of XmlLite.find(book,'sheet')){
      const target=targets.get(s.attrs['r:id']??s.attrs.id);
      if(!target||!target.type.endsWith('/worksheet'))continue;
      const doc=xml(target.path);if(!doc)continue;
      const name=s.attrs.name||'시트',rows=[];let rowNo=0;
      for(const row of kids(kids(doc,'sheetData')[0],'row')){
        rowNo=Number(row.attrs.r)||rowNo+1;let col=0;const cells=[];
        for(const c of kids(row,'c')){
          const letters=/^[A-Z]{1,3}/.exec(c.attrs.r||'')?.[0];
          col=letters?index(letters):col+1;
          const v=value(c);if(v==='')continue; // 서식만 있는 빈 칸은 한도에 넣지 않는다.
          if(col>maxCols)throw new Error('"'+name+'" 시트가 200열을 넘습니다. 필요한 열만 남겨 주세요.');
          cells[col-1]=v;
        }
        if(!cells.length)continue;
        if(rowNo>maxRows)throw new Error('"'+name+'" 시트가 5,000행을 넘습니다. 한 번에 5,000행 이하로 나눠 주세요.');
        rows[rowNo-1]=Array.from(cells,x=>x??'');
      }
      // 세로로 병합한 칸: [열, 첫 줄, 끝 줄] (0부터)
      const merges=kids(kids(doc,'mergeCells')[0],'mergeCell').flatMap(m=>{
        const a=/^([A-Z]{1,3})(\d+):[A-Z]{1,3}(\d+)$/.exec(m.attrs.ref||'');
        return a&&+a[3]>+a[2]?[[index(a[1])-1,a[2]-1,Math.min(a[3],rows.length)-1]]:[];
      });
      sheets.push({name,rows:Array.from(rows,r=>r||[]),...(merges.length?{merges}:{})});
    }
    if(!sheets.length)throw new Error('읽을 수 있는 워크시트가 없습니다.');
    return sheets;
  }

  const column=i=>{let s='';for(i++;i;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s};
  function sheetNames(sheets){
    const used=new Set();
    return sheets.map((s,i)=>{
      const base=String(s.name??'').replace(/[[\]:*?/\\]/g,'_').replace(/[\x00-\x1f]/g,' ').trim().slice(0,31).replace(/^'|'$/g,'_')||'Sheet'+(i+1);
      let name=base;for(let n=2;used.has(name.toLowerCase());n++)name=base.slice(0,31-String(n).length-1)+'_'+n;
      used.add(name.toLowerCase());return name;
    });
  }
  function sheetXml({rows,widths}){
    const cell=(v,r,c)=>{
      if(v===null||v===undefined||v==='')return '';
      const at=' r="'+column(c)+(r+1)+'"'+(r?'':' s="1"');
      return typeof v==='number'&&Number.isFinite(v)?'<c'+at+'><v>'+v+'</v></c>':'<c'+at+' t="inlineStr"><is><t xml:space="preserve">'+XmlLite.escape(v)+'</t></is></c>';
    };
    return head+'<worksheet xmlns="'+main+'">'+(widths?.length?'<cols>'+widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+(Number(w)||9)+'" customWidth="1"/>').join('')+'</cols>':'')
      +'<sheetData>'+rows.map((row,r)=>'<row r="'+(r+1)+'">'+Array.from(row,(v,c)=>cell(v,r,c)).join('')+'</row>').join('')+'</sheetData></worksheet>';
  }
  async function write(sheets){
    if(!sheets.length)throw new Error('저장할 시트가 없습니다.');
    const names=sheetNames(sheets),n=sheets.length,type='application/vnd.openxmlformats-officedocument.spreadsheetml.';
    const font=b=>'<font>'+(b?'<b/>':'')+'<sz val="11"/><name val="맑은 고딕"/></font>';
    return ZipLite.write([
      {name:'[Content_Types].xml',data:head+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="'+type+'sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="'+type+'styles+xml"/>'+sheets.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="'+type+'worksheet+xml"/>').join('')+'</Types>'},
      {name:'_rels/.rels',data:head+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
      {name:'xl/workbook.xml',data:head+'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets>'+names.map((s,i)=>'<sheet name="'+XmlLite.escape(s)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>'},
      {name:'xl/_rels/workbook.xml.rels',data:head+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+sheets.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'<Relationship Id="rId'+(n+1)+'" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>'},
      {name:'xl/styles.xml',data:head+'<styleSheet xmlns="'+main+'"><fonts count="2">'+font(0)+font(1)+'</fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'},
      ...sheets.map((s,i)=>({name:'xl/worksheets/sheet'+(i+1)+'.xml',data:sheetXml(s)})),
    ]);
  }
  return {read,write};
})();
