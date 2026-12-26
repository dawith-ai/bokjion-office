/* 문서 종류마다 다른 종이 서식. 화면, 미리보기, 인쇄가 모두 documentSheet 하나를 쓴다. */

// ---- 종류별 입력 항목: 본문 맨 앞의 두 칸 표로 저장해서 검색·한글 저장·예전 문서와 그대로 어울린다. ----
const kindFields={
 '일반 기안':[['시행 예정일','date'],['관련 근거','text','예: 2026년 사업계획 3쪽']],
 '업무 협조':[['받는 부서','text','예: 운영지원팀'],['협조 기한','date']],
 '사업 계획서':[['사업 기간','text','예: 3월 2일 ~ 6월 30일'],['사업 대상','text','예: 지역 어르신 40명'],['장소','text'],['예산','text','예: 3,200,000원 (보조금)']],
 '사업 결과보고':[['사업 기간','text'],['참여 인원','text','예: 38명 (계획 40명)'],['장소','text'],['집행액','text','예: 2,980,000원 (93%)']],
 '업무일지':[['업무일','date'],['근무 시간','text','예: 09:00 ~ 18:00'],['이용 인원','text','예: 38명']],
 '회의록':[['회의 일시','datetime-local'],['장소','text'],['참석자','text','예: 관장, 복지사업팀 4명'],['안건','text']],
 '공문':[['수신','text','예: 햇살구청장 (복지정책과장)'],['경유','text'],['공개 구분','select',['공개','부분공개','비공개']]],
};
const sheetUnescape=s=>s.replace(/<br>/g,'\n').replace(/&(amp|lt|gt|quot|#39);/g,(_,k)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"}[k]));
const sheetRowPattern='<tr><th>([^<]*)<\\/th><td>((?:[^<]|<br>)*)<\\/td><\\/tr>';
const sheetTable=new RegExp('^<table><tbody>((?:'+sheetRowPattern+')+)<\\/tbody><\\/table>');
const sheetRows=html=>[...html.matchAll(new RegExp(sheetRowPattern,'g'))].map(m=>[sheetUnescape(m[1]),sheetUnescape(m[2])]);
// 본문을 {values, body}로 나눈다. 맨 앞 표의 항목이 모두 이 종류의 항목일 때만 입력 항목으로 본다.
function splitKindBody(kind,body){
 const text=String(body??''),fields=kindFields[kind],marked=text.startsWith('DWDOC1:');
 const m=fields&&marked&&sheetTable.exec(text.slice(7)),rows=m?sheetRows(m[1]):[];
 const known=new Set((fields||[]).map(f=>f[0]));
 if(!rows.length||new Set(rows.map(r=>r[0])).size!==rows.length||!rows.every(([k])=>known.has(k)))return {values:{},body:text};
 const rest=text.slice(7+m[0].length);
 return {values:Object.fromEntries(rows),body:rest?'DWDOC1:'+rest:''};
}
function joinKindBody(kind,values,body){
 const rows=(kindFields[kind]||[]).map(([k])=>[k,String(values[k]??'').trim()]).filter(([,v])=>v);
 if(!rows.length)return body;
 const rest=!body?'':body.startsWith('DWDOC1:')?body.slice(7):'<p>'+esc(body).replace(/\r?\n/g,'<br>')+'</p>';
 return 'DWDOC1:<table><tbody>'+rows.map(([k,v])=>'<tr><th>'+esc(k)+'</th><td>'+esc(v).replace(/\r?\n/g,'<br>')+'</td></tr>').join('')+'</tbody></table>'+rest;
}
function kindInputs(kind,values={}){
 return (kindFields[kind]||[]).map(([label,type,extra])=>{
  const attrs=' data-kind-value="'+esc(label)+'"',value=values[label]||'';
  // 날짜 칸에 못 넣는 예전 값은 글자 칸으로 보여 잃지 않게 한다.
  const native={date:/^\d{4}-\d\d-\d\d$/,'datetime-local':/^\d{4}-\d\d-\d\dT\d\d:\d\d$/}[type],use=native&&value&&!native.test(value)?'text':type;
  return '<label>'+esc(label)+(type==='select'?'<select'+attrs+'>'+['',...extra,...(value&&!extra.includes(value)?[value]:[])].map(v=>'<option value="'+esc(v)+'"'+(v===value?' selected':'')+'>'+esc(v||'고르지 않음')+'</option>').join('')+'</select>':
   '<input type="'+use+'" maxlength="200"'+attrs+(extra?' placeholder="'+esc(extra)+'"':'')+' value="'+esc(value)+'">')+'</label>'}).join('');
}
const readKindInputs=form=>Object.fromEntries([...form.querySelectorAll('[data-kind-value]')].map(e=>[e.dataset.kindValue,e.value]));

// ---- 표기 ----
const sheetDay=x=>{const d=new Date(new Date(x).getTime()+32400000);return isNaN(d)?'':d.getUTCFullYear()+'.\u00a0'+(d.getUTCMonth()+1)+'.\u00a0'+d.getUTCDate()+'.'};
const sheetShortDay=x=>{const d=new Date(new Date(x).getTime()+32400000);return isNaN(d)?'':String(d.getUTCMonth()+1).padStart(2,'0')+'.'+String(d.getUTCDate()).padStart(2,'0')};
const sheetWeek='일월화수목금토';
function sheetText(value){
 const m=/^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d:\d\d)(?::\d\d)?)?$/.exec(String(value??''));
 if(!m)return String(value??'');
 const week=sheetWeek[new Date(Date.UTC(+m[1],m[2]-1,+m[3])).getUTCDay()];
 return (m[1]+'. '+ +m[2]+'. '+ +m[3]+'. ('+week+')').replace(/ /g,'\u00a0')+(m[4]?' '+m[4]:'');
}
function koreanAmount(n){
 if(!Number.isSafeInteger(n)||n<=0)return '';
 const digit='영일이삼사오육칠팔구',small=['','십','백','천'],big=['','만','억','조'];let out='';
 for(let g=0;n>0;g++,n=Math.floor(n/10000)){let part='';for(let i=0,x=n%10000;x>0;i++,x=Math.floor(x/10))if(x%10)part=digit[x%10]+small[i]+part;if(part)out=part+big[g]+out}
 return out+'원정';
}

// ---- 공통 조각 ----
const kv=input=>{const rows=input.filter(Boolean);let half=false;
 // 두 칸씩 놓다가 짝이 없으면 한 줄을 다 쓴다.
 return '<dl class="ds-kv">'+rows.map(([k,v,wide],i)=>{const full=wide||!half&&(!rows[i+1]||rows[i+1][2]);half=full?false:!half;return [k,v,full]}).map(([k,v,wide])=>'<div'+(wide?' class="wide"':'')+'><dt>'+esc(k)+'</dt><dd>'+(v===''||v==null?'&nbsp;':esc(sheetText(v)).replace(/\n/g,'<br>'))+'</dd></div>').join('')+'</dl>'};
const sheetDept=id=>{const s=data.adminSettings,d=s?.memberDepartments?.find(a=>a.user_id===id)?.department_id;return s?.departments?.find(x=>x.id===d)?.name||''};
const sheetNo=d=>d.registration_number?docNo(d.registration_number)+(d.registration_source==='legacy'?' (이전 문서 소급 등록)':''):'결재 요청하면 붙습니다';
const sheetAuthor=d=>d.author_id||data.user.id;
// 임시저장한 날이 아니라 결재를 요청한 날. 예전 문서는 created_at이 임시저장한 날이라 이력을 먼저 본다.
const submittedAt=d=>(d.history||[]).find(h=>h.action==='문서 상신')?.created_at||d.created_at||new Date();
const sheetWho=id=>name(id)+(memberTitle(id)?' '+memberTitle(id):'');
const sheetOrg=()=>'<div class="ds-ci">'+orgLogoHtml(40)+'<strong>'+esc(data.organization?.name)+'</strong></div>';
const sheetFoot=()=>'<p class="ds-foot">'+orgLogoHtml(30)+'<strong>'+esc(data.organization?.name)+'</strong></p>';
const spaced=t=>'<h2 class="ds-title">'+esc(t)+'</h2>';
const sheetBody=(html,label='')=>'<div class="ds-body">'+(label?'<h3 class="ds-label">'+label+'</h3>':'')+'<div class="doc-rendered">'+html+'</div></div>';
const sheetPlain=text=>text?DawithEditor.bodyHtml(text):'<p class="ds-none">적은 내용이 없습니다.</p>';
const nameSeal=(who,label='')=>'<span class="ds-seal'+(who.length>3?' long':'')+'"><span class="sr-only">'+esc(label)+'</span><b aria-hidden="true">'+esc(who.slice(0,4))+'</b></span>';

// 직원이 넣은 도장 그림이 있으면 그것을, 없으면 이름 도장을 찍는다.
const stampSeal=(d,id,label)=>d.stamps?.[id]?'<span class="ds-seal ds-stamp"><img src="'+esc(d.stamps[id])+'" alt="'+esc(label)+'"></span>':nameSeal(name(id),label);

// 결재선 한 칸마다 지금 상태와 처리한 날짜·의견. 화면 옆 결재선과 종이의 결재란이 함께 쓴다.
const isCoop=(d,id)=>(d.cooperators||[]).includes(id);
function approvalSteps(d){
 const done=(d.history||[]).filter(h=>/^(결재|대결|전결) (승인|반려)$/.test(h.action));
 // 전결한 뒤의 단계는 생략이다. 관례대로 전결한 사람 칸에는 '전결', 마지막 칸에는 그 사람의 도장을 찍는다.
 const cut=done.findIndex(h=>h.action==='전결 승인'),last=(d.approvers||[]).length-1;
 return (d.approvers||[]).map((id,i)=>{
  const step=d.step||0;
  const coop=isCoop(d,id);
  if(cut>=0&&i>=cut)return {id,coop,state:i===cut?'approved':'skipped',by:'',own:false,final:i===cut,seal:i===last?done[cut].actor_id:'',at:i===cut||i===last?done[cut].created_at:'',note:i===cut?done[cut].detail||'':''};
  // 한 단계에 처리 기록이 하나씩 남으므로 순서가 곧 단계다. 기록이 모자라면 사람으로 찾는다.
  const event=cut>=0||done.length===step+(d.status==='rejected'?1:0)?done[i]:done.find(h=>h.actor_id===id),settled=i<step||i===step&&d.status==='rejected';
  const state=i<step?'approved':i===step&&d.status==='pending'?'waiting':i===step&&d.status==='rejected'?'rejected':'none';
  const by=settled&&/^대결/.test(event?.action||'')?event.actor_id:'';
  return {id,coop,state,by,own:state==='approved'&&!by&&isOwnFinal(d,i),at:state==='approved'||state==='rejected'?event?.created_at||'':'',note:event?.detail||''};
 });
}
const stepWords={approved:'승인',waiting:'대기',rejected:'반려',skipped:'생략',none:''};
function signBox(d){
 const author=sheetAuthor(d),cell=(title,mark,day)=>'<div class="ds-sign" role="listitem"><span class="ds-sign-title">'+esc(title)+'</span><span class="ds-sign-mark">'+mark+'</span><span class="ds-sign-day">'+esc(day)+'</span></div>';
 const steps=approvalSteps(d).map(s=>cell((s.coop?'협조 ':'')+(memberTitle(s.id)||name(s.id)),
  s.final?'<em>전결</em>':s.seal?stampSeal(d,s.seal,name(s.seal)+' 전결'):s.state==='approved'?(s.by?'<em>대결</em>'+stampSeal(d,s.by,name(s.by)+' 대결'):(s.own?'<em>전결</em>':'')+stampSeal(d,s.id,name(s.id)+' '+(s.own?'전결':'승인'))):
  s.state==='none'?'<span class="ds-wait">'+esc(memberTitle(s.id)?name(s.id):'')+'</span>':'<span class="ds-'+(s.state==='rejected'?'reject':'wait')+'">'+stepWords[s.state]+'</span>',s.at?sheetShortDay(s.at):''));
 return '<div class="ds-signs"><span class="ds-signs-side" aria-hidden="true">결재</span><div class="ds-signs-row" role="list" aria-label="결재란">'+
  cell('담당',d.status?stampSeal(d,author,name(author)+' 기안'):'<span class="ds-wait">'+esc(name(author))+'</span>',d.status?sheetShortDay(submittedAt(d)):'')+steps.join('')+'</div></div>';
}
const sheetHead=(d,title,left='')=>sheetOrg()+'<div class="ds-head"><div class="ds-head-main">'+spaced(title)+left+'</div>'+signBox(d)+'</div>';
const askLine=(text,d,signer)=>'<div class="ds-ask"><p>'+text+'</p><p>'+esc(sheetDay(submittedAt(d)))+'</p><p class="ds-signer">'+signer+' <strong>'+esc(name(sheetAuthor(d)))+'</strong> '+(d.status?stampSeal(d,sheetAuthor(d),'인'):'(인)')+'</p></div>';
const toOrg=()=>'<p class="ds-to">'+orgLogoHtml(30)+'<strong>'+esc(data.organization?.name)+' 귀하</strong></p>';
const baseMeta=d=>[['문서번호',sheetNo(d)],['기안일',sheetDay(submittedAt(d))],['기안자',sheetWho(sheetAuthor(d))],['소속',sheetDept(sheetAuthor(d))]];

// ---- 사람이 쓰는 문서 ----
const fieldRow=(values,keys)=>keys.map(([k,wide])=>[k,values[k]||'',wide]);
const kindSheets={
 '일반 기안':(d,v,html)=>sheetHead(d,'기안서')+kv([...baseMeta(d),...fieldRow(v,[['시행 예정일'],['관련 근거']]),['제목',d.title||'제목 없음',true]])+sheetBody(html)+sheetFoot(),
 '업무 협조':(d,v,html)=>sheetHead(d,'업무 협조전')+'<div class="ds-route"><div><small>보내는 곳</small><strong>'+esc(sheetDept(sheetAuthor(d))||data.organization?.name)+'</strong><span>'+esc(sheetWho(sheetAuthor(d)))+'</span></div><i aria-hidden="true">→</i><div><small>받는 곳</small><strong>'+esc(v['받는 부서']||'받는 부서를 적지 않음')+'</strong><span>'+(v['협조 기한']?esc(sheetText(v['협조 기한']))+'까지':'기한 없음')+'</span></div></div>'+
  kv([['문서번호',sheetNo(d)],['기안일',sheetDay(submittedAt(d))],['제목',d.title||'제목 없음',true]])+sheetBody(html,'협조를 부탁드리는 내용')+sheetFoot(),
 '사업 계획서':(d,v,html)=>'<div class="ds-cover">'+sheetOrg()+'<div class="ds-head"><div class="ds-head-main"></div>'+signBox(d)+'</div><p class="ds-kicker">사업 계획서</p><h2>'+esc(d.title||'제목 없음')+'</h2><p class="ds-byline">'+esc([sheetNo(d),sheetDay(submittedAt(d)),[sheetDept(sheetAuthor(d)),sheetWho(sheetAuthor(d))].filter(Boolean).join(' ')].join('  |  '))+'</p></div>'+
  '<h3 class="ds-label">사업 개요</h3>'+kv(fieldRow(v,[['사업 기간'],['사업 대상'],['장소'],['예산']]))+sheetBody(html)+sheetFoot(),
 '사업 결과보고':(d,v,html)=>sheetHead(d,'사업 결과보고서')+kv([['사업명',d.title||'제목 없음',true],['문서번호',sheetNo(d)],['보고일',sheetDay(submittedAt(d))],['보고자',sheetWho(sheetAuthor(d))],['장소',v['장소']||'']])+
  '<div class="ds-figures">'+['사업 기간','참여 인원','집행액'].map(k=>'<div><small>'+k+'</small><strong>'+esc(sheetText(v[k]||'—'))+'</strong></div>').join('')+'</div>'+sheetBody(html)+sheetFoot(),
 '업무일지':(d,v,html)=>sheetHead(d,'업무일지','<p class="ds-dayline">'+esc(sheetText(v['업무일'])||sheetDay(submittedAt(d)))+'</p>')+kv([['작성자',sheetWho(sheetAuthor(d))],['소속',sheetDept(sheetAuthor(d))],['근무 시간',v['근무 시간']||''],['이용 인원',v['이용 인원']||''],['제목',d.title||'제목 없음',true]])+
  '<div class="ds-boxed">'+sheetBody(html,'오늘 한 일')+'</div><p class="ds-fine">문서번호 '+esc(sheetNo(d))+'</p>',
 '회의록':(d,v,html)=>sheetHead(d,'회의록')+kv([['회의명',d.title||'제목 없음',true],['일시',v['회의 일시']||''],['장소',v['장소']||''],['참석자',v['참석자']||'',true],['안건',v['안건']||'',true],['작성자',sheetWho(sheetAuthor(d))],['문서번호',sheetNo(d)]])+'<div class="ds-boxed">'+sheetBody(html,'회의 내용')+'</div>'+sheetFoot(),
 '공문':officialLetter,
};
function officialLetter(d,v,html){
 const l=orgSettingsNow().letterhead||{},steps=approvalSteps(d);
 const sender=l.sender||data.organization?.name||'',signer=(id,extra)=>'<span>'+esc((isCoop(d,id)?'협조 ':'')+(memberTitle(id)||'담당'))+' <b>'+esc(name(id))+'</b>'+extra+'</span>';
 const address=[l.zip&&'우 '+l.zip,l.address].filter(Boolean).join(' '),contact=[l.phone&&'전화 '+l.phone,l.fax&&'전송 '+l.fax,l.email,v['공개 구분']].filter(Boolean).join('  /  ');
 return '<div class="ds-letterhead">'+orgLogoHtml(56)+'<h2>'+esc(data.organization?.name)+'</h2></div>'+
  '<dl class="ds-letter-to"><div><dt>수신</dt><dd>'+esc(v['수신']||'')+'</dd></div><div><dt>(경유)</dt><dd>'+esc(v['경유']||'')+'</dd></div><div><dt>제목</dt><dd><strong>'+esc(d.title||'제목 없음')+'</strong></dd></div></dl>'+
  sheetBody(html)+'<div class="ds-sender"><strong>'+esc(sender)+'</strong>'+(d.seal?'<img src="'+esc(d.seal)+'" alt="직인">':'')+'</div>'+
  '<div class="ds-letter-foot"><p class="ds-letter-signs">'+signer(sheetAuthor(d),'')+steps.map(s=>signer(s.id,s.state==='approved'?' <em>'+(s.by?'대결 '+esc(name(s.by))+' ':s.own||s.final?'전결 ':'')+esc(sheetShortDay(s.at))+'</em>':s.state==='none'?'':' <em>'+stepWords[s.state]+'</em>')).join('')+'</p>'+
  '<p>시행 '+esc(sheetNo(d))+(d.status==='approved'?' ('+esc(sheetDay(steps.at(-1)?.at||d.updated_at))+')':'')+'</p>'+(address||l.homepage?'<p>'+esc([address,l.homepage].filter(Boolean).join('  /  '))+'</p>':'')+(contact?'<p>'+esc(contact)+'</p>':'')+'</div>';
}

// ---- 업무 화면에서 만드는 문서: 서버가 정해진 줄 순서로 적은 본문을 읽는다. 맞지 않으면 null ----
const after=(line,label)=>String(line??'').startsWith(label)?line.slice(label.length):null;
// 뒤쪽에 금액 줄이 또 있으면 어느 쪽이 등록된 금액인지 알 수 없으므로 0을 돌려 원문 그대로 보이게 한다.
function readMoney(lines,at){
 const money=/^금액: ([\d,]+)원$/,amount=money.exec(lines[at]||'');
 return amount&&!lines.slice(at+1).some(x=>money.test(x))?Number(amount[1].replace(/,/g,'')):0;
}
const moneyRow=n=>'<div class="ds-money"><span>금액</span><strong>금 '+esc(koreanAmount(n))+'</strong><b>₩'+n.toLocaleString('ko-KR')+'</b></div>';
const erpSheets={
 '재직증명서':(d,lines)=>certificateSheet(d,lines),
 '경력증명서':(d,lines)=>certificateSheet(d,lines),
 '지출 품의':(d,lines)=>{
  const [project,account,f,day,,...reason]=lines,fund=after(f,'재원: '),due=after(day,'예정일: '),amount=readMoney(lines,4);if(fund===null||due===null||!amount)return null;
  return sheetHead(d,'지출 품의서')+moneyRow(amount)+kv([['건명',d.title,true],['사업',project],['예산 과목',account],['재원',fund],['지출 예정일',due],...baseMeta(d)])+sheetBody(sheetPlain(reason.join('\n')),'품의 사유와 산출 근거')+askLine('위와 같이 품의합니다.',d,'품의자')+sheetFoot()},
 '지출 결의':(d,lines)=>resolutionSheet(d,lines,true),
 '수입 결의':(d,lines)=>resolutionSheet(d,lines,false),
 '휴가 신청':(d,lines)=>{
  const [,span,rest,...reason]=lines,m=/^(.+) ~ (.+)$/.exec(span||''),r=/^휴게 (\d+)분 \/ (?:(\d+)년 연차|(.+)) (\d+)분$/.exec(rest||'');if(!m||!r)return null;
  const many=/^쉬는 근무일 (\d+)일: (.+)$/.exec(reason[0]||'');if(many)reason.shift();
  const gone=(data.modules?.hr||[]).filter(x=>x.doc_id===d.id&&x.cancel_status==='approved');
  return sheetHead(d,'휴가 신청서')+kv([['신청인',name(d.author_id)],['직위',memberTitle(d.author_id)||roles[data.members?.find(x=>x.user_id===d.author_id)?.role]||''],['소속',sheetDept(d.author_id)],['종류',r[3]||r[2]+'년 연차'],['시작',m[1]],['끝',m[2]],['쓰는 시간',sheetHours(+r[4])],['휴게시간',r[1]+'분'],...(many?[['쉬는 근무일',many[1]+'일 ('+many[2]+')',true]]:[]),['사유',reason.join('\n'),true],['문서번호',sheetNo(d),true],...(gone.length?[['취소된 날',gone.map(x=>dayLabel(x.work_date)).join(', ')+' (취소 결재 완료)',true]]:[])])+
   askLine('위와 같이 휴가를 신청합니다.',d,'신청인')+toOrg()},
 '공문 접수':d=>{
  const [,...rest]=letterBody(d).split('\n'),keys=['보낸 곳','문서번호','받은 날','받은 방법','처리 기한','담당자'],read=keys.map((k,i)=>after(rest[i],k+': '));if(read.some(x=>x===null))return null;
  const memo=rest.slice(keys.length).join('\n');
  return sheetHead(d,'공문 접수')+kv([['제목',d.title,true],['보낸 곳',read[0]],['보낸 곳 문서번호',read[1]],['받은 날',read[2]],['받은 방법',read[3]],['접수번호',sheetNo(d)],['접수한 사람',sheetWho(d.author_id)],['처리 기한',read[4]||'없음'],['담당자',read[5]]])+(memo?sheetBody(sheetPlain(memo),'메모'):'')+sheetFoot()},
 '휴가 취소 신청':(d,lines)=>{
  const [,from,time,days,...reason]=lines,origin=after(from,'원래 신청: '),t=/^(돌려받는 연차|취소하는 .+) (\d+)분$/.exec(time||''),day=/^취소하는 날 (\d+)일: (.+)$/.exec(days||'');if(origin===null||!t||!day)return null;
  return sheetHead(d,'휴가 취소 신청서')+kv([['신청인',name(d.author_id)],['소속',sheetDept(d.author_id)],['원래 신청',origin,true],['취소하는 날',day[1]+'일 ('+day[2]+')',true],[t[1],sheetHours(+t[2])],['문서번호',sheetNo(d)],['취소 사유',reason.join('\n'),true]])+askLine('위와 같이 승인된 휴가를 취소합니다.',d,'신청인')+toOrg()},
 '초과근무 신청':(d,lines)=>overtimeSheet(d,lines,false),
 '초과근무 결과보고':(d,lines)=>overtimeSheet(d,lines,true),
 '근태 정정':(d,lines)=>{
  const [,old,next,...reason]=lines,a=/^기존 (.*) ~ (.*)$/.exec(old||''),b=/^변경 (.*) ~ (.*)$/.exec(next||'');if(!a||!b)return null;
  return sheetHead(d,'근태 정정 신청서')+kv(baseMeta(d))+'<div class="ds-compare"><table><thead><tr><th></th><th>출근</th><th>퇴근</th></tr></thead><tbody><tr><th>지금 기록</th><td>'+esc(sheetText(a[1]))+'</td><td>'+esc(sheetText(a[2]))+'</td></tr><tr class="new"><th>바꿀 기록</th><td>'+esc(sheetText(b[1]))+'</td><td>'+esc(sheetText(b[2]))+'</td></tr></tbody></table></div>'+sheetBody(sheetPlain(reason.join('\n')),'정정 사유')+askLine('위와 같이 근태 기록을 바로잡아 주시기 바랍니다.',d,'신청인')+toOrg()},
 '성과실적 검토':(d,lines)=>{
  const [head,ver,goal,sum,...months]=lines,h=/^(.*) \/ (.*) \((.*)\)$/.exec(head||''),version=after(ver,'검토 버전: '),total=(line,label)=>/^\d+$/.test(after(line,label)??'')?Number(after(line,label)):null,plan=total(goal,'연 목표: '),actual=total(sum,'실적 누계: ');
  const rows=months.map(x=>/^(\d+)월: 목표 (\d+), 실적 (\d+)$/.exec(x));if(!h||version===null||plan===null||actual===null||rows.length!==12||rows.some(x=>!x))return null;
  const rate=(a,p)=>p?Math.round(a/p*100)+'%':'—';
  return sheetHead(d,'성과실적 검토서')+kv([['사업',h[1]],['지표',h[2]],...baseMeta(d)])+'<div class="ds-figures">'+[['연 목표',plan.toLocaleString('ko-KR')+h[3]],['실적 누계',actual.toLocaleString('ko-KR')+h[3]],['달성률',rate(actual,plan)]].map(([k,x])=>'<div><small>'+k+'</small><strong>'+esc(x)+'</strong></div>').join('')+'</div>'+
   '<table class="ds-table"><thead><tr><th>월</th><th>목표 ('+esc(h[3])+')</th><th>실적 ('+esc(h[3])+')</th><th>달성률</th></tr></thead><tbody>'+rows.map(x=>'<tr><th>'+x[1]+'월</th><td>'+Number(x[2]).toLocaleString('ko-KR')+'</td><td>'+Number(x[3]).toLocaleString('ko-KR')+'</td><td>'+rate(+x[3],+x[2])+'</td></tr>').join('')+'</tbody></table><p class="ds-fine">검토 버전 '+esc(version)+'</p>'+sheetFoot()},
};
const sheetHours=min=>{const h=Math.floor(min/60),m=min%60;return [h&&h+'시간',m&&m+'분'].filter(Boolean).join(' ')||'0분'};
function resolutionSheet(d,lines,out){
 const [,project,account,f,p,day,,...note]=lines,fund=after(f,'재원: '),party=after(p,'거래처: '),due=after(day,'예정일: '),amount=readMoney(lines,6);
 if(fund===null||party===null||due===null||!amount)return null;
 const proof=after(note[0],'수입 증빙 번호: ');
 return sheetHead(d,out?'지출 결의서':'수입 결의서')+moneyRow(amount)+
  '<table class="ds-table ds-ledger"><thead><tr><th>사업</th><th>예산 과목</th><th>재원</th><th>금액 (원)</th></tr></thead><tbody><tr><td>'+esc(project)+'</td><td>'+esc(account)+'</td><td>'+esc(fund)+'</td><td>'+amount.toLocaleString('ko-KR')+'</td></tr></tbody><tfoot><tr><th colspan="3">합계</th><td>'+amount.toLocaleString('ko-KR')+'</td></tr></tfoot></table>'+
  kv([['건명',d.title,true],[out?'받는 곳':'내는 곳',party],[out?'지출 예정일':'수입 예정일',due],proof!==null&&['증빙 번호',proof,true],...baseMeta(d)])+sheetBody(sheetPlain((proof!==null?note.slice(1):note).join('\n')),'적요')+
  askLine(out?'위와 같이 지출하고자 합니다.':'위와 같이 수입하고자 합니다.',d,'결의자')+sheetFoot();
}
const weekWords=(min,top=52)=>sheetHours(min)+(min>top*60?' (1주 '+top+'시간을 '+sheetHours(min-top*60)+' 넘습니다)':' ('+top+'시간까지 '+sheetHours(top*60-min)+' 남음)');
function overtimeSheet(d,lines,report){
 const [,day,span,rest,...more]=lines,week=!report&&/^그 주 예상 근무 (\d+)분(?: \/ 기준 (\d+)시간)?$/.exec(more[0]||''),tail=week?more.slice(1):more,r=/^휴게 (\d+)분 \/ (\d+)분$/.exec(rest||''),diff=/^신청 (\d+)분 \/ 차이 (-?\d+)분$/.exec(tail[0]||'');
 if(!r||!/ ~ /.test(span||'')||report&&!diff)return null;
 return sheetHead(d,report?'초과근무 결과보고서':'초과근무 신청서')+kv([['근무자',sheetWho(d.author_id)],['소속',sheetDept(d.author_id)],['근무일',day],['근무 시각',span],['휴게시간',r[1]+'분'],['문서번호',sheetNo(d)],week&&['그 주 예상 근무',weekWords(+week[1],+(week[2]||52)),true]])+
  '<div class="ds-figures">'+(report?[['신청한 시간',sheetHours(+diff[1])],['실제 근무',sheetHours(+r[2])],['차이',(+diff[2]>0?'+':+diff[2]<0?'−':'')+sheetHours(Math.abs(+diff[2]))]]:[['신청 시간',sheetHours(+r[2])]]).map(([k,x])=>'<div><small>'+k+'</small><strong>'+esc(x)+'</strong></div>').join('')+'</div>'+
  sheetBody(sheetPlain(tail.slice(report?1:0).join('\n')),report?'한 일과 결과':'초과근무 사유')+askLine(report?'위와 같이 근무한 결과를 보고합니다.':'위와 같이 초과근무를 신청합니다.',d,report?'보고자':'신청인')+toOrg();
}

// 재직·경력증명서: 결재 중에는 신청서, 끝나면 증명서로 보인다.
const certificateNames=['재직증명서','경력증명서'];
function certificateSheet(d,lines){
 const [,...rest]=lines,keys=['성명','입사일','퇴사일','소속','직위','담당 업무','용도','제출처'],read=keys.map((k,i)=>after(rest[i],k+': '));
 if(rest.length!==keys.length||read.some(x=>x===null))return null;
 const v=Object.fromEntries(keys.map((k,i)=>[k,read[i]])),career=d.kind==='경력증명서',gone=!!v['퇴사일'];
 const period=sheetText(v['입사일'])+' ~ '+(gone?sheetText(v['퇴사일']):'현재');
 if(d.status!=='approved')return sheetHead(d,d.kind+' 신청서')+kv([['성명',v['성명']],['재직 기간',period,true],v['소속']&&['소속',v['소속']],v['직위']&&['직위',v['직위']],v['담당 업무']&&['담당 업무',v['담당 업무'],true],['용도',v['용도']],['제출처',v['제출처']],...baseMeta(d)])+askLine('위와 같이 '+(career?'경력':'재직')+'증명서 발급을 신청합니다.',d,'신청인')+toOrg();
 const l=orgSettingsNow().letterhead||{},steps=approvalSteps(d),contact=[[l.zip&&'우 '+l.zip,l.address].filter(Boolean).join(' '),l.phone&&'전화 '+l.phone].filter(Boolean).join('  /  ');
 return '<p class="ds-fine">발급번호 '+esc(sheetNo(d))+'</p><div class="ds-letterhead">'+orgLogoHtml(56)+'<h2>'+esc(d.kind)+'</h2></div>'+
  kv([['성명',v['성명']],['생년월일',''],v['소속']&&['소속',v['소속']],v['직위']&&['직위',v['직위']],['재직 기간',period,true],v['담당 업무']&&['담당 업무',v['담당 업무'],true],['용도',v['용도'],true],v['제출처']&&['제출처',v['제출처'],true]])+
  '<div class="ds-ask"><p>'+(gone?'위 사람은 우리 기관에서 위와 같이 근무하였음을 증명합니다.':'위 사람은 우리 기관에 재직하고 있음을 증명합니다.')+'</p><p>'+esc(sheetDay(steps.at(-1)?.at||d.updated_at))+'</p></div>'+
  '<div class="ds-sender"><strong>'+esc(l.sender||data.organization?.name)+'</strong>'+(d.seal?'<img src="'+esc(d.seal)+'" alt="직인">':'')+'</div>'+(contact?'<p class="ds-fine ds-center">'+esc(contact)+'</p>':'');
}

// 기관 양식으로 쓴 문서: 입력 항목은 표로, 나머지는 종류별 서식에 넣는다.
function splitTemplateBody(body){
 const text=String(body??''),head='DWDOC1:<h3>양식 입력 항목</h3>';
 const m=text.startsWith(head)&&sheetTable.exec(text.slice(head.length));
 return m?{rows:sheetRows(m[1]),body:'DWDOC1:'+text.slice(head.length+m[0].length)}:{rows:[],body:text};
}
// 접수한 뒤 담당자나 기한을 바꾸면 종이와 한글 파일에도 바뀐 것이 나와야 한다. 여섯째와 일곱째 줄이 기한과 담당자다.
function letterBody(d){
 const l=d.kind==='공문 접수'&&d.letter;
 return l?.handler_id?d.body.split('\n').map((x,i)=>i===5?'처리 기한: '+l.due_on:i===6?'담당자: '+name(l.handler_id):x).join('\n'):String(d.body??'');
}
function documentSheet(d){
 const erp=erpSheets[d.kind]?.(d,String(d.body??'').split('\n'));let inner=erp;
 if(!inner){
  const form=splitTemplateBody(d.body),{values,body}=splitKindBody(d.kind,form.body);
  // 양식의 입력 항목 이름이 이 종류의 칸과 같으면 그 자리에 넣는다.
  const own=new Set((kindFields[d.kind]||[]).map(f=>f[0])),extra=form.rows.filter(([k,v])=>{
   // 같은 이름이 또 나오면 덮어쓰지 않고 표에 남긴다. 결재자가 못 보는 값이 없어야 한다.
   if(!own.has(k)||Object.hasOwn(values,k))return true;
   values[k]=v==='—'?'':v;return false;
  });
  const html=(extra.length?kv(extra.map(([k,v])=>[k,v==='—'?'':v,v.length>24||v.includes('\n')])):'')+(body||!form.rows.length&&!Object.keys(values).length?DawithEditor.bodyHtml(body):'');
  inner=kindSheets[d.kind]?.(d,values,html)??sheetHead(d,d.kind)+kv([...baseMeta(d),['제목',d.title||'제목 없음',true]])+sheetBody(html)+sheetFoot();
 }
 return '<article class="doc-print-sheet" data-sheet="'+esc(d.kind)+'">'+(['withdrawn','rejected'].includes(d.status)?'<p class="ds-void">'+(d.status==='withdrawn'?d.kind==='공문 접수'?'접수를 취소한':'회수한':'반려된')+' 문서입니다</p>':'')+inner+(d.id&&!certificateNames.includes(d.kind)?'<p class="doc-attachment-print"><b>붙임</b> <span data-attachment-print>확인 중</span></p>':'')+'</article>';
}
