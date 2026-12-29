// 기존 자료 가져오기: 유형 → 파일·붙여넣기 → 열 연결 → 검증 → 등록.
// 서버는 300행씩 받으므로 긴 표는 나누어 보내고, 화면의 행 번호는 항상 원본 표의 행 번호다.
const migMonths=Array.from({length:12},(_,i)=>i+1);
// [키, 표준 열 이름, 다른 이름, {required, number}]
const migCode=['code','사업코드',['코드','사업번호','프로그램코드'],{ask:'사업코드 (없으면 번호를 붙임)'}];
// 예산과 실적은 사업코드가 없으면 사업명으로 사업을 찾는다.
const migCodeOrName=['code','사업코드',[...migCode[2],'사업명','사업','프로그램명','프로그램'],{required:true,ask:'사업코드 또는 사업명'}];
const migTypes={
 projects:{label:'사업 목록',tab:'erp',key:['code'],keyLabel:'사업코드가',total:['code','name'],
  note:'담당자는 이름이나 이메일로 적으면 됩니다. 사업코드 열이 없으면 S001부터 번호를 붙입니다.',example:['S001','경로식당',''],
  fields:[migCode,['name','사업명',['사업','프로그램','프로그램명'],{required:true}],['owner','담당자',['담당','담당자명','담당자이메일','담당자ID','책임자'],{}]]},
 budgets:{label:'예산 편성',tab:'budget',key:['code','account','fund'],keyLabel:'사업코드·예산과목·재원이',total:['code','account','fund'],
  note:'같은 연도의 사업 목록을 먼저 등록하세요. 사업코드가 없으면 사업명으로 찾습니다. 금액은 원 단위로 등록합니다.',example:['S001','급식비','보조금',12000000],
  fields:[migCodeOrName,['account','예산과목',['과목','목','세목','계정과목'],{required:true}],['fund','재원',['재원구분','예산구분'],{required:true}],['amount','본예산',['예산액','예산','편성액','당초예산','금액'],{required:true,number:true}]]},
 metrics:{label:'월별 목표·실적',tab:'performance',key:['code','name'],keyLabel:'사업코드·성과지표가',total:['code','name'],
  note:'같은 연도의 사업 목록을 먼저 등록하세요. 사업코드가 없으면 사업명으로 찾습니다. 빈 칸은 0으로 등록합니다.',example:['S001','연인원','명',...Array(12).fill(100),...Array(12).fill(0)],
  fields:[migCodeOrName,['name','성과지표',['지표','지표명','실적항목'],{required:true}],['unit','단위',[],{required:true}],
   ...migMonths.map(n=>['plan'+n,n+'월목표',[n+'월계획','목표'+n+'월','계획'+n+'월'],{number:true}]),
   ...migMonths.map(n=>['actual'+n,n+'월실적',[n+'월','실적'+n+'월'],{number:true}])]},
 staff:{label:'직원 초대',tab:'members',key:['email'],keyLabel:'이메일이',total:[],
  note:'로그인에 쓸 이메일이 필요합니다. 역할은 일반 직원, 결재 관리자, 회계 담당 중 하나이고 비우면 일반 직원입니다. 메일은 보내지 않습니다. 등록한 뒤 직원 메뉴에서 가입 링크를 복사해 보내세요.',example:['직원 이메일로 수정','일반 직원',''],
  fields:[['email','이메일',['메일','email','e-mail','로그인이메일'],{required:true}],['role','역할',['권한'],{}],['department','부서명',['부서','소속','팀','팀명'],{}]]},
 leave:{label:'연차 부여',tab:'hr',key:['member'],keyLabel:'직원이',total:[],
  note:'직원은 이름이나 이메일로 적으세요. 남은 일수가 아니라 그해에 부여한 전체 일수를 0.5일 단위로 적습니다. 이미 부여한 직원은 근태·초과근무 메뉴에서 고치세요.',example:['직원 이름으로 수정',15],
  fields:[['member','직원',['이메일','성명','이름','직원명'],{required:true}],['days','연차일수',['부여일수','연차','발생연차','총연차'],{required:true,number:true}]]}
};
const migMaxRows=5000,migBatchRows=300,migBatchBytes=170000;
const migFresh=()=>({sheets:null,sheet:0,header:0,map:{},done:new Set(),ready:null,errors:[]});
let mig=migFresh();

const migNorm=v=>String(v??'').toLowerCase().replace(/[\s_()\-./]/g,'');
const migText=v=>String(v??'').replace(/\s+/g,' ').trim();
const migBlank=row=>!row.some(x=>migText(x));
const migLabel=(type,key)=>migTypes[type].fields.find(x=>x[0]===key)[1];
const migColumn=i=>(i>25?String.fromCharCode(64+Math.floor(i/26)):'')+String.fromCharCode(65+i%26)+'열';

// 같은 열 이름이 두 번 이상 나오면 짐작하지 않고 비워 둔다.
function migAutoMap(headerRow,type){
 const columns=new Map(),map={},used=new Set();
 headerRow.forEach((v,i)=>{for(const k of new Set([migNorm(v),migNorm(String(v??'').replace(/\((원|명|일|회|건)\)/g,''))]))if(k)columns.set(k,[...(columns.get(k)||[]),i])});
 for(const [key,label,aliases] of migTypes[type].fields)for(const name of [label,...aliases]){
  const hit=columns.get(migNorm(name));
  if(hit?.length===1&&!used.has(hit[0])){map[key]=hit[0];used.add(hit[0]);break}
 }
 return map;
}
// '목표 | 실적' 아래 1월~12월이 두 번 나오는 두 줄 제목은 윗줄 이름을 붙여 구분하고,
// 위아래로 병합해 아랫줄이 빈 칸은 윗줄 이름을 쓴다.
function migHeader(rows,h){
 const row=rows[h]||[],count=new Map();
 for(const v of row){const k=migNorm(v);if(k)count.set(k,(count.get(k)||0)+1)}
 let group='';
 return Array.from(row,(v,i)=>{group=migText(rows[h-1]?.[i])||group;return count.get(migNorm(v))>1&&group?group+' '+migText(v):migText(v)||migText(rows[h-1]?.[i])});
}
const migScore=(rows,h,type)=>Object.keys(migAutoMap(migHeader(rows,h),type)).length;
function migGuessHeader(rows,type){
 let best=Math.max(0,rows.findIndex(r=>!migBlank(r))),score=0;
 for(let h=0;h<Math.min(10,rows.length);h++){const n=migScore(rows,h,type);if(n>score){best=h;score=n}}
 return best;
}
// 빈 칸은 null, 숫자가 아니면 NaN. 회계 서식의 '-'는 0이다.
function migNumber(v){
 const s=String(v??'').replace(/[\s,원명일회₩]/g,'');
 return !s?null:s==='-'?0:/^\d+(\.\d+)?(e\+?\d+)?$/i.test(s)?Number(s):NaN;
}
// 예산 표만 '사무비 소계'처럼 이름이 붙은 줄도 합계로 본다. 성과지표에는 '이용인원 합계'가 실제로 있다.
const migTotal=(v,named)=>(named?/^계$|(합계|소계|총계)$/:/^(총?합계|소계|총계|계)$/).test(migNorm(v).replace(/[[\]<>〈〉【】]/g,''));
function migKey(type,d){return JSON.stringify(migTypes[type].key.map(k=>['email','member'].includes(k)?String(d[k]).toLowerCase():d[k]))}
function migDuplicates(type,records){
 const seen=new Map(),errors=[];
 for(const r of records){const k=migKey(type,r.data);if(seen.has(k))errors.push({row:r.row,message:seen.get(k)+'행과 '+migTypes[type].keyLabel+' 같습니다.'});else seen.set(k,r.row)}
 return errors;
}
// 병합된 칸은 첫 줄에만 값이 있다. 제목 아래에서 세로로 병합한 칸은 그 값으로 읽는다.
function migMerged(merges,header){
 const from=new Map();
 for(const [col,top,bottom] of merges||[])if(top>header)for(let i=top+1;i<=bottom;i++)from.set(i+','+col,top);
 return from;
}
// existing은 그 연도에 이미 있는 사업 [{code,name}]이다.
function migBuild({rows,header,map,type,ownerId='',done=new Set(),merges=[],existing=[]}){
 const {fields,total}=migTypes[type],missing=fields.filter(([k,,,o])=>o.required&&map[k]===undefined).map(x=>x[1]);
 if(missing.length)throw Error('필수 열을 연결하세요: '+missing.join(', '));
 const used=new Map();
 for(const [k,label] of fields)if(map[k]!==undefined){if(used.has(map[k]))throw Error('같은 열을 두 항목에 연결했습니다: '+used.get(map[k])+', '+label);used.set(map[k],label)}
 if(type==='metrics'&&!fields.some(([k,,,o])=>o.number&&map[k]!==undefined))throw Error('월별 목표나 실적 열을 하나 이상 연결하세요.');
 const good=[],errors=[],skipped=[],merged=migMerged(merges,header);let count=0,filled=0,serial=0;
 const numbered=type==='projects'&&map.code===undefined,codes=new Set(existing.map(x=>x.code)),plain=v=>migText(v).replace(/ /g,''),names=new Map(existing.map(x=>[plain(x.name),'이미 등록된 사업과']));
 const nextCode=()=>{let c;do c='S'+String(++serial).padStart(3,'0');while(codes.has(c));return c};
 for(let i=header+1;i<rows.length;i++){
  const source=rows[i],row=i+1,d={},bad=[];
  if(migBlank(source)||done.has(row))continue;
  const cell=k=>map[k]===undefined?'':migText(source[map[k]]);
  // 금액까지 채우면 같은 돈을 두 번 세므로 글자 칸만 채운다.
  const text=k=>cell(k)||migText(rows[merged.get(row-1+','+map[k])]?.[map[k]]);
  // 연결하지 않은 순번 열에 '합계'라고 적은 줄도 합계다.
  if(migTotal(source.find(x=>migText(x)))||total.length&&(total.some(k=>migTotal(text(k),type==='budgets'))||total.every(k=>!text(k)))){skipped.push(row);continue}
  if(++count>migMaxRows)throw Error('한 번에 5,000행까지 가져올 수 있습니다. 표를 나누어 주세요.');
  for(const [k,label,,o] of fields){
   const v=o.number?cell(k):text(k);
   if(!o.number){d[k]=v;if(v&&!cell(k))filled++;if((o.required||k==='code'&&!numbered)&&!v)bad.push(label+' 칸이 비어 있습니다.'+(total.length?' 병합된 셀이면 병합을 풀고 칸마다 채워 주세요.':''));continue}
   const n=migNumber(v);
   if(n===null){if(o.required)bad.push(label+' 칸이 비어 있습니다.');d[k]=0}
   else if(Number.isNaN(n)||k!=='days'&&!Number.isSafeInteger(n))bad.push(label+'에 0 이상의 '+(k==='days'?'숫자':'정수')+'를 적어 주세요. (현재 값: '+v.slice(0,30)+')');
   else d[k]=n;
  }
  if(bad.length){errors.push({row,message:bad.join(' ')});continue}
  if(numbered){
   const same=names.get(plain(d.name));
   if(same){errors.push({row,message:same+' 사업명이 같습니다. 다른 사업이면 사업코드 열을 넣어 구분해 주세요.'});continue}
   names.set(plain(d.name),row+'행과');d.code=nextCode();
  }
  if(type==='projects')d.owner=d.owner||ownerId;
  if(type==='staff')d.role=d.role||'일반 직원';
  good.push({row,data:type==='metrics'?{code:d.code,name:d.name,unit:d.unit,plan:migMonths.map(n=>d['plan'+n]),actual:migMonths.map(n=>d['actual'+n])}:d});
 }
 const twice=migDuplicates(type,good),out=new Set(twice.map(e=>e.row));
 return {records:good.filter(r=>!out.has(r.row)),errors:[...errors,...twice].sort((a,b)=>a.row-b.row),skipped,filled,numbered};
}
// 서버 한도는 글자 수와 바이트 수 양쪽에 걸린다. 한글은 3바이트로 센다.
const migBytes=v=>{const s=JSON.stringify(v);return s.length+s.replace(/[\x00-\x7f]/g,'').length*2};
function migBatches(records){
 const split=list=>list.length>1&&migBytes(list.map(r=>r.data))>migBatchBytes?[...split(list.slice(0,list.length>>1)),...split(list.slice(list.length>>1))]:[list];
 const out=[];for(let i=0;i<records.length;i+=migBatchRows)out.push(...split(records.slice(i,i+migBatchRows)));return out;
}
const migRequest=(action,type,year,batch,offset)=>({action,type,...(type==='staff'?{}:{year}),offset,rows:batch.map(r=>r.data)});
// 모든 묶음을 검증한다. 서버가 해석한 값(담당자 ID 등)을 등록에 그대로 쓴다.
async function migPreview(send,type,year,built,progress=()=>{}){
 const records=[],errors=[...built.errors];let offset=0;
 for(const batch of migBatches(built.records)){
  const r=await send(migRequest('migration_preview',type,year,batch,offset));
  for(const e of r.errors||[])errors.push({row:batch[e.row-offset-2]?.row??e.row,message:e.message});
  if(r.ok)r.rows.forEach((data,i)=>records.push({row:batch[i].row,data}));
  offset+=batch.length;progress(offset,built.records.length);
 }
 errors.push(...migDuplicates(type,records));
 return {records,errors:errors.sort((a,b)=>a.row-b.row)};
}
async function migCommit(send,type,year,records,progress=()=>{}){
 let offset=0,last=0;
 for(const batch of migBatches(records)){
  try{await send(migRequest('migration_commit',type,year,batch,offset))}
  catch(e){
   const from=offset,reason=String(e.message).replace(/^(\d+)행/gm,(all,n)=>(batch[n-from-2]?.row??n)+'행');
   // 응답을 받지 못했으면 이 묶음은 등록되었을 수도 있다.
   const rest=e.status?batch[0].row+'행부터는 등록되지 않았습니다.':batch[0].row+'행~'+batch.at(-1).row+'행은 연결이 끊겨 등록 여부를 확인하지 못했습니다. 다시 검증하면 이미 등록된 행을 알려 드립니다.';
   return {ok:false,done:records.slice(0,offset),message:(last?last+'행까지 등록되었습니다. ':'')+rest,reason:e.status?reason:''};
  }
  offset+=batch.length;last=batch.at(-1).row;progress(offset,records.length);
 }
 return {ok:true,done:records};
}

function migrationSection(types=Object.keys(migTypes)){
 mig=migFresh();
 const members=data.members.filter(m=>m.role!=='retired'),departments=(data.adminSettings?.departments||[]).map(d=>d.name);
 return '<section class="panel" data-migration-panel><h2>기존 자료 가져오기</h2><p class="muted">엑셀 파일을 그대로 올리거나, 엑셀·Google 스프레드시트에서 범위를 복사해 붙여넣으세요. 열 이름이 달라도 아래에서 연결할 수 있습니다. 기존 자료는 바꾸지 않고 새 항목만 등록합니다.</p><form data-action="migration_preview" class="workform" novalidate>'
 +'<h3>1. 자료 유형</h3><div class="form-grid"><label>가져올 자료<select name="type">'+types.map(k=>[k,migTypes[k]]).map(([k,t])=>'<option value="'+k+'">'+t.label+'</option>').join('')+'</select></label><label data-migration-year>회계연도<input type="number" name="year" min="2000" max="2100" value="'+new Date().getFullYear()+'"></label></div>'
 +'<label data-migration-owner>담당자 칸이 비어 있으면<select name="ownerId">'+members.map(m=>'<option value="'+esc(m.user_id)+'" '+(m.user_id===data.user.id?'selected':'')+'>'+esc(m.name)+' · '+esc(roles[m.role]||'')+'</option>').join('')+'</select></label>'
 +'<p class="muted" data-migration-note>'+migTypes.projects.note+'</p><p class="muted" data-migration-departments hidden>'+(departments.length?'등록된 부서: '+esc(departments.join(', ')):'등록된 부서가 없습니다. 부서까지 넣으려면 기관 설정의 부서·직원·양식에서 부서를 먼저 만드세요.')+'</p>'
 +'<h3>2. 파일 또는 붙여넣기</h3><label>엑셀·CSV 파일<input type="file" name="migrationFile" accept=".xlsx,.csv,.tsv,.txt"></label><label>또는 복사한 표 붙여넣기<textarea name="migrationText" rows="5" placeholder="열 이름이 있는 줄까지 함께 복사해 붙여넣으세요."></textarea></label><div class="actions"><button type="button" class="primary" data-migration-read>열 연결 확인</button><button type="button" data-migration-template>빈 양식 받기</button></div>'
 +'<div data-migration-message></div><div data-migration-map hidden></div><div data-migration-result></div></form></section>';
}
const migForm=()=>document.querySelector('form[data-action="migration_preview"]');
const migPart=(f,name)=>f.querySelector('[data-migration-'+name+']');
function migFocus(box){const h=box.querySelector('h3');if(h){h.tabIndex=-1;h.focus({preventScroll:true});box.scrollIntoView({block:'start'})}}
function migClearCheck(f){mig.ready=null;mig.errors=[];migPart(f,'result').innerHTML='';migPart(f,'message').innerHTML=''}
function migSkipped(rows,list){return list.slice(0,10).map(n=>n+'행 '+(migText(rows[n-1].find(x=>migText(x)&&Number.isNaN(migNumber(x)))).slice(0,20)||'이름 없음')).join(', ')+(list.length>10?' 등':'')}
function migChooseSheet(type,sheet){
 const scores=mig.sheets.map(s=>migScore(s.rows,migGuessHeader(s.rows,type),type));
 mig.sheet=sheet??scores.indexOf(Math.max(...scores));mig.header=migGuessHeader(mig.sheets[mig.sheet].rows,type);
 mig.map=migAutoMap(migHeader(mig.sheets[mig.sheet].rows,mig.header),type);
}
// 금액 표의 '단위: 천원'은 그대로 올리면 1,000배 작은 예산이 된다.
const migThousand=(rows,header)=>rows.slice(0,header+1).some(r=>r.some(v=>/(천|백만)원/.test(migNorm(v))));
function migSample(key){const rows=mig.sheets[mig.sheet].rows,c=mig.map[key];if(c===undefined)return '';for(const r of rows.slice(mig.header+1)){const v=migText(r[c]);if(v)return '예: '+v.slice(0,40)}return '이 열은 비어 있습니다.'}
function migRenderMap(f){
 const box=migPart(f,'map'),type=f.elements.type.value;box.hidden=!mig.sheets;
 if(!mig.sheets){box.innerHTML='';return}
 const rows=mig.sheets[mig.sheet].rows,head=migHeader(rows,mig.header),width=rows.slice(0,50).reduce((n,r)=>Math.max(n,r.length),0);
 const columns=Array.from({length:width},(_,i)=>i).filter(i=>head[i]||rows.slice(mig.header+1,mig.header+50).some(r=>migText(r[i])));
 const option=(value,text,on)=>'<option value="'+value+'"'+(on?' selected':'')+'>'+esc(text)+'</option>';
 const pick=([key,label,,o])=>'<div><label>'+(o.ask||label)+(o.required?' (필수)':'')+'<select name="map_'+key+'" data-migration-field="'+key+'">'+option('','연결 안 함',mig.map[key]===undefined)+columns.map(i=>option(i,migColumn(i)+' · '+(head[i].slice(0,30)||'이름 없음'),mig.map[key]===i)).join('')+'</select></label><small data-migration-sample="'+key+'">'+esc(migSample(key))+'</small></div>';
 const fields=migTypes[type].fields,months=type==='metrics'?fields.filter(x=>x[3].number):[],main=fields.filter(x=>!months.includes(x)),linked=months.filter(x=>mig.map[x[0]]!==undefined).length;
 box.innerHTML='<h3>3. 열 연결</h3><p class="muted">복지온 항목마다 내 표의 어느 열인지 골라 주세요. 이름이 비슷한 열은 미리 연결해 두었습니다.</p>'
 +(type==='budgets'&&migThousand(rows,mig.header)?'<p class="notice">표에 천원·백만원 단위 표시가 있습니다. 금액은 적힌 숫자 그대로 원으로 등록되니, 원 단위로 바꾼 뒤 가져오세요.</p>':'')
 +'<div class="form-grid">'+(mig.sheets.length>1?'<label>시트<select name="migrationSheet">'+mig.sheets.map((s,i)=>option(i,s.name,i===mig.sheet)).join('')+'</select></label>':'')
 +'<label>열 이름이 있는 줄<select name="migrationHeader">'+rows.slice(0,10).map((r,i)=>option(i,(i+1)+'행: '+(r.map(migText).filter(Boolean).slice(0,4).join(', ').slice(0,50)||'빈 줄'),i===mig.header)).join('')+'</select></label></div>'
 +'<div class="form-grid">'+main.map(pick).join('')+'</div>'
 +(months.length?'<details class="work-details"'+(linked?'':' open')+'><summary>월별 열 24개 중 '+linked+'개 연결됨</summary><p class="muted">연결하지 않은 달은 0으로 등록합니다.</p><div class="form-grid">'+months.map(pick).join('')+'</div></details>':'')
 +'<div class="actions"><button type="button" class="primary" data-migration-check>검증하기</button></div>';
}
function migrationTypeChanged(f){
 const type=f.elements.type.value;
 migPart(f,'owner').hidden=type!=='projects';migPart(f,'year').hidden=type==='staff';migPart(f,'departments').hidden=type!=='staff';migPart(f,'note').textContent=migTypes[type].note;
 mig.done=new Set();migClearCheck(f);if(mig.sheets)migChooseSheet(type);migRenderMap(f);
}
async function migLoad(file,text){
 if(file&&text.trim())throw Error('파일과 붙여넣기 중 하나만 사용해 주세요.');
 if(!file&&!text.trim())throw Error('파일을 고르거나 표를 붙여넣어 주세요.');
 if(file&&/\.xls$/i.test(file.name))throw Error('오래된 엑셀 파일(.xls)입니다. 엑셀에서 "다른 이름으로 저장 → Excel 통합 문서(.xlsx)"로 저장한 뒤 올려 주세요.');
 const xlsx=file&&/\.xlsx$/i.test(file.name);
 if(file&&!xlsx&&!/\.(csv|tsv|txt)$/i.test(file.name))throw Error('xlsx, csv, tsv, txt 파일만 가져올 수 있습니다.');
 if(xlsx&&typeof XlsxLite==='undefined')throw Error('엑셀 읽기 모듈을 불러오지 못했습니다. CSV로 저장해 올려 주세요.');
 if(file?file.size>(xlsx?5242880:1048576):text.length>1048576)throw Error(xlsx?'엑셀 파일은 5MB까지 올릴 수 있습니다.':'1MB까지 가져올 수 있습니다. 표를 나누어 주세요.');
 const bytes=file&&await file.arrayBuffer();
 // 암호를 건 xlsx와 이름만 바꾼 xls는 옛 오피스 꾸러미(D0 CF 11 E0)로 시작한다.
 if(xlsx&&[208,207,17,224].every((x,i)=>new Uint8Array(bytes)[i]===x))throw Error('암호가 걸렸거나 오래된 엑셀 파일입니다. 엑셀에서 암호를 풀고 "Excel 통합 문서(.xlsx)"로 다시 저장해 주세요.');
 const sheets=xlsx?await XlsxLite.read(bytes):[{name:file?file.name:'붙여넣은 표',rows:migCsv(file?migDecode(bytes):text)}];
 const filled=sheets.filter(s=>s.rows.filter(r=>!migBlank(r)).length>1);
 if(!filled.length)throw Error('열 이름과 자료가 함께 있는 표를 찾지 못했습니다.');
 return filled;
}
// 요청이 끝날 때까지 폼을 잠근다. 그사이 화면이나 기관이 바뀌면 결과를 버린다.
async function migBusy(f,slot,work){
 if(busy||!['admin','finance'].includes(data.role))return; // 회계 담당은 예산만 가져온다. 화면과 서버가 자료 유형을 가린다.
 const activeOrg=org,controls=[...f.querySelectorAll('button,input,select,textarea')];busy=true;controls.forEach(x=>x.disabled=true);
 try{await work(()=>activeOrg===org&&f.isConnected)}
 catch(e){if(f.isConnected)migPart(f,slot).innerHTML='<p class="notice" role="alert">'+esc(e.message)+'</p>';else say(e.message)}
 finally{busy=false;controls.forEach(x=>x.disabled=false)}
}
function migrationRead(f){return migBusy(f,'message',async live=>{
 mig=migFresh();migClearCheck(f);migRenderMap(f);
 const sheets=await migLoad(f.elements.migrationFile.files[0],f.elements.migrationText.value);if(!live())return;
 mig.sheets=sheets;migChooseSheet(f.elements.type.value);migRenderMap(f);migFocus(migPart(f,'map'));
})}
const migProject=code=>esc(code+' '+(data.modules.projects.find(p=>p.code===code&&Number(p.year)===mig.ready.year)?.name||''));
const migShow={
 projects:[['사업코드','사업명','담당자'],r=>[esc(r.code),esc(r.name),esc(name(r.ownerId))]],
 budgets:[['사업','예산과목','재원','본예산(원)'],r=>[migProject(r.code),esc(r.account),esc(r.fund),fmt(r.amount)]],
 metrics:[['사업','성과지표','단위','연간 목표','연간 실적'],r=>[migProject(r.code),esc(r.name),esc(r.unit),fmt(sum(r.plan)),fmt(sum(r.actual))]],
 staff:[['이메일','역할','부서'],r=>[esc(r.email),esc(roles[r.role]),esc(r.department||'미배정')]],
 leave:[['직원','연차일수'],r=>[esc(name(r.member)),esc(r.days)+'일']]
};
function migrationCheck(f){return migBusy(f,'result',async live=>{
 migClearCheck(f);const type=f.elements.type.value,year=Number(f.elements.year.value),out=migPart(f,'result');
 if(type!=='staff'&&!(Number.isInteger(year)&&year>=2000&&year<=2100))throw Error('회계연도를 네 자리로 적어 주세요.');
 // 다른 사람이나 끊긴 요청이 먼저 등록한 사업까지 보고 번호와 이름을 견준다.
 if(['projects','budgets','metrics'].includes(type)){const fresh=await api();if(!live())return;if(fresh.modules)data.modules=fresh.modules}
 const sheet=mig.sheets[mig.sheet],existing=data.modules.projects.filter(x=>Number(x.year)===year);
 const built=migBuild({rows:sheet.rows,merges:sheet.merges,existing,header:mig.header,map:mig.map,type,ownerId:f.elements.ownerId.value,done:mig.done});
 const skipped=(built.skipped.length?'<p class="muted">합계·소계이거나 항목 이름이 빈 '+built.skipped.length+'행은 뺐습니다. 등록할 자료가 섞였는지 확인하세요: '+esc(migSkipped(sheet.rows,built.skipped))+'</p>':'')+(built.filled?'<p class="muted">병합된 칸 '+fmt(built.filled)+'개는 병합한 첫 칸의 값으로 읽었습니다.</p>':'')+(built.numbered?'<p class="notice">사업코드 열을 연결하지 않아 번호를 새로 붙였습니다. 표에 코드가 있으면 3번에서 그 열을 연결한 뒤 다시 검증하세요.</p>':''),done=mig.done.size?'<p class="muted">이미 등록한 '+fmt(mig.done.size)+'행은 다시 등록하지 않습니다.</p>':'';
 if(!built.records.length&&!built.errors.length)throw Error('가져올 자료 행이 없습니다. 열 이름이 있는 줄을 다시 골라 주세요.');
 out.innerHTML='<p role="status">자료를 확인하고 있습니다.</p>';
 const checked=await migPreview(async b=>{if(!live())throw Error('화면이 바뀌어 검증을 멈췄습니다.');return api(b)},type,year,built,(n,all)=>{if(live())out.firstChild.textContent=fmt(n)+' / '+fmt(all)+'행을 확인했습니다.'});
 if(!live())return;
 mig.errors=checked.errors;
 if(checked.errors.length){
  const wrong=new Set(checked.errors.map(e=>e.row)).size;
  out.innerHTML='<h3>4. 검증 결과</h3><p class="notice">'+fmt(wrong)+'행을 고쳐야 합니다. 아직 아무것도 등록하지 않았습니다. 표를 고친 뒤 다시 올려 주세요.</p>'+skipped+done+table(['행','고칠 내용'],checked.errors.slice(0,100).map(e=>[e.row+'행',esc(e.message)]))+(checked.errors.length>100?'<p class="muted">처음 100건만 보입니다. 전체는 파일로 받아 보세요.</p>':'')+'<div class="actions"><button type="button" data-migration-errors>오류 표시한 표 받기</button></div>';
 }else{
  mig.ready={type,year,records:checked.records};const list=checked.records,[head,show]=migShow[type],n=fmt(list.length);
  const amount=type==='budgets'?' 본예산 합계는 '+fmt(sum(list.map(r=>r.data.amount)))+'원입니다.':type==='leave'?' 연차 합계는 '+fmt(sum(list.map(r=>r.data.days)))+'일입니다.':'';
  out.innerHTML='<h3>4. 검증 결과</h3><p>'+n+'건을 등록할 수 있습니다.'+amount+' 원본과 맞는지 확인하세요.</p>'+skipped+done+table(head,list.slice(0,20).map(r=>show(r.data)))+(list.length>20?'<p class="muted">처음 20건만 보입니다.</p>':'')+'<h3>5. 등록</h3><div class="actions"><button type="button" class="primary" data-migration-commit>'+n+'건 등록</button></div>';
 }
 migFocus(out);
})}
function migrationCommit(f){
 const ready=mig.ready;if(!ready||busy)return;
 const {type,year,records}=ready,count=fmt(records.length),label=migTypes[type].label;
 if(!confirm((type==='staff'?'':year+'년 ')+label+' '+count+'건을 등록할까요?'))return;
 return migBusy(f,'result',async live=>{
  migClearCheck(f);const out=migPart(f,'result');out.innerHTML='<p role="status">등록하고 있습니다. 끝날 때까지 이 화면을 닫지 마세요.</p>';
  const r=await migCommit(async b=>{if(!live())throw Object.assign(Error('화면이 바뀌어 등록을 멈췄습니다.'),{status:409});return api(b)},type,year,records,(n,all)=>{if(live())out.firstChild.textContent=fmt(n)+' / '+fmt(all)+'건을 등록했습니다. 끝날 때까지 이 화면을 닫지 마세요.'});
  if(!live()){say(r.ok?label+' '+count+'건을 등록했습니다.':r.message);return}
  if(!r.ok){
   for(const x of r.done)mig.done.add(x.row);
   out.innerHTML='<h3>5. 등록</h3><p class="notice">'+esc(r.message)+(r.reason?'<br>'+esc(r.reason):'')+'</p><p class="muted">‘검증하기’를 다시 누르면 남은 행만 확인합니다.</p>';migFocus(out);return;
  }
  await load();const next=migForm();if(!next||org!==data.organization?.id)return;
  next.elements.type.value=type;next.elements.year.value=year||next.elements.year.value;migrationTypeChanged(next);
  const done=migPart(next,'result');done.innerHTML='<h3>등록했습니다</h3><p>'+label+' '+count+'건을 등록했습니다.'+(type==='staff'?' 직원 메뉴에서 가입 링크를 복사해 한 명씩 보내세요.':'')+'</p><div class="actions"><button type="button" data-tab="'+migTypes[type].tab+'">등록한 자료 보기</button></div>';migFocus(done);
 });
}
async function migDownload(title,rows){
 const xlsx=typeof XlsxLite!=='undefined',body=xlsx?await XlsxLite.write([{name:'자료',rows}]):'\uFEFF'+rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
 const url=URL.createObjectURL(new Blob([body],{type:xlsx?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv;charset=utf-8'})),a=document.createElement('a');
 a.href=url;a.download=title+(xlsx?'.xlsx':'.csv');document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
// 원본 표를 그대로 두고 맨 끝에 '오류' 열만 더한다. 행 번호가 화면과 같다.
function migErrorSheet(rows,header,errors){
 const width=rows.reduce((n,r)=>Math.max(n,r.length),0),notes=new Map();
 for(const e of errors)notes.set(e.row,[...(notes.get(e.row)||[]),e.message]);
 return rows.map((r,i)=>[...Array.from({length:width},(_,c)=>r[c]??''),i===header?'오류':(notes.get(i+1)||[]).join(' ')]);
}
function migrationSubmit(b,f){if(b.action!=='migration_preview')return false;void(mig.sheets?migrationCheck(f):migrationRead(f));return true}
function migrationClick(b){
 const wanted='migrationStaff'in b.dataset?'staff':b.dataset.migrationOpen;
 if(wanted){show('backup');const f=migForm();if(f){f.elements.type.value=wanted;migrationTypeChanged(f);f.scrollIntoView({block:'start'});f.elements.type.focus({preventScroll:true})}return true}
 const f=b.closest('form[data-action="migration_preview"]');if(!f)return false;const d=b.dataset,type=f.elements.type.value;
 if('migrationRead'in d)void migrationRead(f);
 else if('migrationCheck'in d)void migrationCheck(f);
 else if('migrationCommit'in d)void migrationCommit(f);
 else if('migrationTemplate'in d)migDownload('복지온_'+migTypes[type].label.replace(/[ ·]/g,'_')+'_양식',[migTypes[type].fields.map(x=>x[1]),migTypes[type].example]).catch(e=>say(e.message));
 else if('migrationErrors'in d)migDownload('복지온_가져오기_오류',migErrorSheet(mig.sheets[mig.sheet].rows,mig.header,mig.errors)).catch(e=>say(e.message));
 else return false;
 return true;
}
function migrationChanged(f,field){
 const key=field.dataset.migrationField;
 if(field.name==='type'){migrationTypeChanged(f);return}
 if(['migrationFile','migrationText'].includes(field.name)){mig=migFresh();migRenderMap(f)}
 else if(field.name==='year')mig.done=new Set()
 else if(field.name==='migrationSheet'){mig.done=new Set();migChooseSheet(f.elements.type.value,Number(field.value));migRenderMap(f);f.elements.migrationSheet.focus()}
 else if(field.name==='migrationHeader'){mig.header=Number(field.value);mig.map=migAutoMap(migHeader(mig.sheets[mig.sheet].rows,mig.header),f.elements.type.value);migRenderMap(f);f.elements.migrationHeader.focus()}
 else if(key){if(field.value==='')delete mig.map[key];else mig.map[key]=Number(field.value);f.querySelector('[data-migration-sample="'+key+'"]').textContent=migSample(key)}
 migClearCheck(f);
}
// 직접 입력하는 칸은 input, 고르는 칸은 change에서 한 번만 처리한다.
for(const kind of ['input','change'])document.addEventListener(kind,e=>{const f=e.target.closest?.('form[data-action="migration_preview"]');if(f&&['migrationText','year'].includes(e.target.name)===(kind==='input'))migrationChanged(f,e.target)});
