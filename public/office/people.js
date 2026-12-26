/* 내 도장, 재직·경력증명서, 연차 사용 촉진 기록. */
// ---- 도장 ----
let stampDraft='';
function stampPanel(){
 stampDraft='';const now=data.myStamp;
 return '<section class="panel"><h2>내 도장</h2><p class="muted">결재란에 이름 도장 대신 찍힙니다. 흰 종이에 찍은 도장을 사진으로 찍어 올려도 됩니다. 바꾸면 다음 결재부터 새 도장이 찍히고, 이미 처리한 문서는 그대로입니다.</p>'+
  '<form class="workform" data-action="stamp_save"><div data-stamp-preview>'+(now?'<span class="stamp-now"><img src="'+esc(now)+'" alt="지금 쓰는 내 도장"></span>':'<p class="empty">아직 넣지 않았습니다. 이름 도장이 찍힙니다.</p>')+'</div><label>도장 그림 (PNG, JPEG)<input type="file" accept="image/png,image/jpeg" data-stamp-file></label><div class="actions"><button class="primary">도장 저장</button>'+(now?'<button type="button" data-stamp-remove>도장 빼기</button>':'')+'</div></form></section>';
}
async function stampPick(input){
 const file=input.files[0],preview=input.form.querySelector('[data-stamp-preview]');stampDraft='';if(!file)return;
 let image='';try{if(!['image/png','image/jpeg'].includes(file.type))throw 0;image=await orgShrinkImage(file,40000,true)}catch{say('그림을 열지 못했습니다. PNG나 JPEG 파일을 골라 주세요.');input.value='';return}
 if(!input.isConnected||input.files[0]!==file)return;
 if(!image){say('더 단순한 그림을 골라 주세요.');input.value='';return}
 stampDraft=image;preview.innerHTML='<span class="stamp-now"><img src="'+esc(image)+'" alt="저장할 도장 미리보기"></span><p class="muted">아직 저장하지 않았습니다. 도장 저장을 누르세요.</p>';
}

// ---- 증명서 ----
function certificatePanel(){
 const admin=data.role==='admin',hires=data.modules.leavePlan?.hires||[],people=data.members.map(m=>[m.user_id,m.name+(m.role==='retired'?' (퇴직)':'')]);
 return boxDetails('재직·경력증명서 신청',form('certificate_submit',
  '<p>결재가 끝나면 기관 로고와 직인이 들어간 증명서를 인쇄할 수 있습니다.</p><div class="form-grid">'+(admin?choice('누구의 증명서','userId',people,true,data.user.id):'')+
  '<label>증명서 종류<select name="kind">'+certificateNames.map(x=>'<option>'+x+'</option>').join('')+'</select></label>'+
  (admin?'<label>입사일 (저장된 입사일이 없을 때)<input type="date" name="hireDate"></label><label>퇴사일 (퇴직한 직원만)<input type="date" name="endDate"></label>':'')+
  '<label>담당 업무 (선택)<input name="duty" maxlength="100" placeholder="예: 경로식당 운영"></label>'+field('용도','purpose','maxlength="100" placeholder="예: 은행 제출용"')+'<label>제출처 (선택)<input name="submitTo" maxlength="100"></label></div>'+
  orgCheck('showPosition','소속과 직위도 적기',true)+'<p class="muted">증명서에는 본인이 원하는 내용만 적습니다. 생년월일은 저장하지 않으니 인쇄한 뒤 손으로 적으세요.'+(admin&&!hires.length?' 입사일은 근태 화면의 입사일로 연차 계산에서 저장합니다.':'')+'</p>'+approverFields(),'증명서 결재 요청'));
}
// ---- 연차 사용 촉진 ----
const noticeRows=()=>data.modules.leaveNotices?.rows||[];
const noticeRemaining=(id,year)=>data.modules.hrAdvanced?.balances.find(x=>x.user_id===id&&x.year===year)?.remaining||0;
const noticeSent=(p,round)=>noticeRows().find(x=>x.user_id===p.user_id&&x.period_end===p.end&&x.round===round);
const sentDay=n=>new Date(Date.parse(n.sent_at)+324e5).toISOString().slice(0,10);
// 1년 미만 직원은 새로 생긴 연차의 1차를 따로 보낸다. 그 뒤로는 2차 마감일도 그 연차의 날짜를 쓴다.
const noticeDue=(p,one)=>p.late1&&sentDay(one)>=p.late1[0]?p.late2:p.round2;
const noticeTwo=p=>{const one=noticeSent(p,1),two=noticeSent(p,2);return two&&(!one||two.sent_at>=one.sent_at)?two:null};
const noticeLate=(p,today)=>p.late1&&today>=p.late1[0]&&today<=p.late1[1];
const noticeDays=min=>{const w=workDayMinutes();return duration(min)+(min%w?'':' ('+min/w+'일)')};
const workDayMinutes=()=>{const w=orgSettingsNow().workHours;return Math.min(480,clockMinutes(w.end)-clockMinutes(w.start)-w.breakMinutes)};
const canReply=n=>n.user_id===data.user.id&&n.round===1&&koreaToday()<=n.period_end;
function leaveNoticeTodos(){
 const out=[],today=koreaToday();
 for(const n of noticeRows())if(n.user_id===data.user.id&&today<=n.period_end&&(!n.read_at||canReply(n)&&!n.reply))out.push(['연차 안내',n.round===1?'남은 연차 '+duration(n.unused_minutes)+'을 언제 쓸지 정해 주세요':'기관이 정한 휴가 날짜를 확인해 주세요',date(n.sent_at)+' · '+esc(name(n.sent_by)),btn('안내 열기','leave-notice',n.id,'primary')]);
 if(data.role!=='admin'||!orgModuleOn('hr'))return out;
 const left=(data.modules.leaveNotices?.periods||[]).filter(p=>noticeRemaining(p.user_id,p.year)>0);
 const first=left.filter(p=>today>=p.round1[0]&&today<=p.round1[1]&&!noticeSent(p,1)||noticeLate(p,today)&&!(noticeSent(p,1)&&sentDay(noticeSent(p,1))>=p.late1[0]));
 if(first.length)out.push(['연차 촉진','1차 안내를 보낼 직원 '+first.length+'명','보내는 기간이 열흘 안팎입니다',btn('보내기','leave-promote','1')]);
 const second=left.filter(p=>{const one=noticeSent(p,1);return one&&!one.reply&&!noticeTwo(p)&&today>dayAdd(sentDay(one),10)&&today<=noticeDue(p,one)});
 if(second.length)out.push(['연차 촉진','답이 없어 휴가 날짜를 정해 줄 직원 '+second.length+'명',dayLabel(second.map(p=>noticeDue(p,noticeSent(p,1))).sort()[0])+'까지 알려야 합니다',btn('정하기','leave-promote','1')]);
 return out;
}
const datePicker=(min,max,list=[])=>'<div data-dates><input type="hidden" name="dates" value="'+esc(JSON.stringify(list))+'"><div class="row date-add"><label>쉴 날<input type="date" min="'+min+'" max="'+max+'" data-date-input></label><button type="button" data-date-add>날짜 넣기</button></div><ul class="date-list" aria-label="고른 날짜">'+dateChips(list)+'</ul></div>';
const dateChips=list=>list.length?list.map(x=>'<li>'+dayLabel(x)+' ('+weekDayNames[(new Date(x+'T00:00:00Z').getUTCDay()+6)%7]+') <button type="button" data-date-remove="'+x+'" aria-label="'+dayLabel(x)+' 빼기">×</button></li>').join(''):'<li class="muted">아직 고르지 않았습니다.</li>';
function datesSet(box,list){list.sort();box.querySelector('[name=dates]').value=JSON.stringify(list);box.querySelector('.date-list').innerHTML=dateChips(list)}
function leaveNoticePanel(){
 if(!orgModuleOn('hr')&&!noticeRows().length)return '';
 const today=koreaToday(),mine=noticeRows().filter(n=>n.user_id===data.user.id).slice(0,4);
 const own=mine.length?'<section class="panel" data-leave-mine><h2>받은 연차 안내</h2><ul class="list">'+mine.map(n=>'<li><div class="row"><div><strong>'+n.year+'년 연차 '+n.round+'차 안내</strong><div class="muted">'+date(n.sent_at)+' 받음 · 남은 연차 '+duration(n.unused_minutes)+(n.reply?' · '+n.reply.map(dayLabel).join(', ')+'에 쓰겠다고 답함':'')+(n.dates.length?' · 정해진 날 '+n.dates.map(dayLabel).join(', '):'')+'</div></div>'+btn('안내 열기','leave-notice',n.id)+'</div>'+
  (canReply(n)?'<form data-action="leave_notice_reply" class="workform"><input type="hidden" name="id" value="'+esc(n.id)+'">'+datePicker(today,n.period_end,(n.reply||[]).filter(x=>x>=today))+'<p class="muted">계획을 알리는 답입니다. 실제로 쉬려면 휴가 신청도 올려야 합니다.</p><div class="actions"><button class="primary">'+(n.reply?'답 고치기':'쓸 날 알리기')+'</button></div></form>':'')+'</li>').join('')+'</ul></section>':'';
 if(data.role!=='admin'||!data.modules.leaveNotices?.periods)return own;
 const periods=data.modules.leaveNotices.periods,range=([a,b])=>dayLabel(a)+' ~ '+dayLabel(b),left=periods.filter(p=>noticeRemaining(p.user_id,p.year)>0);
 const state=p=>{const one=noticeSent(p,1),two=noticeTwo(p);return two?'2차 보냄':one?one.reply?'답 받음':one.read_at?'읽음, 답 없음':'보냄, 읽지 않음':today<p.round1[0]?'아직 때가 아님':today<=p.round1[1]||noticeLate(p,today)?'<strong>지금 1차 기간</strong>':'1차 기간 지남'};
 const table1=table(['직원','남은 연차 (시간)','쓸 수 있는 마지막 날','1차 안내','2차 안내','지금 상태'],left.map(p=>{const min=noticeRemaining(p.user_id,p.year),open=today>=p.round1[0]&&today<=p.round1[1]||noticeLate(p,today);
  return ['<label class="check-name"><input type="checkbox" name="pick:'+esc(p.user_id)+'"'+(open&&!noticeSent(p,1)?' checked':'')+'> '+esc(name(p.user_id))+'</label>','<input class="hours-cell" type="number" name="hours:'+esc(p.user_id)+'" min="0.25" max="1440" step="any" value="'+ +(min/60).toFixed(2)+'" aria-label="'+esc(name(p.user_id))+' 남은 연차 시간">',
   p.end+(p.first?'<br><small class="muted">입사 1년 미만</small>':p.firstEnd?'<br><small class="muted">달마다 생긴 연차는 '+p.firstEnd+'</small>':''),range(p.round1)+(p.late1?'<br><small class="muted">새로 생긴 연차 '+range(p.late1)+'</small>':''),dayLabel(p.round2)+'까지'+(p.late2?'<br><small class="muted">새로 생긴 연차 '+dayLabel(p.late2)+'까지</small>':''),state(p)]}));
 const sent=noticeRows().filter(n=>n.sent_at);
 return own+'<div data-leave-promote>'+boxDetails('연차 사용 촉진 (근로기준법 제61조)',
  '<p>연차가 남은 직원에게 두 번에 걸쳐 알리고, 언제 보냈고 읽었는지와 답을 남깁니다. 정해진 기간에 알리지 않으면 남은 연차를 돈으로 줘야 할 수 있습니다. 직원 5명 이상 기관에 적용됩니다.</p>'+
  (left.length?form('leave_notice_send','<input type="hidden" name="round" value="1"><h3>1차: 남은 연차를 알리고 쓸 날을 물어보기</h3>'+table1,'고른 직원에게 1차 안내 보내기')+(left.some(p=>p.firstEnd)?'<p class="notice">지난해 들어온 직원은 첫 1년에 달마다 생긴 연차가 입사 1년이 되는 날 전에 먼저 끝납니다. 이 화면은 지난해 부여한 연차와 올해 부여한 연차 가운데 한쪽만 보여 줍니다. 휴가 기록과 맞춰 보고 남은 연차 시간을 고쳐 보내세요. 마지막 날이 12월 31일로 나온 직원은, 달마다 생긴 연차를 따로 알려야 합니다.</p>':''):'<p class="empty">연차를 부여했고 남은 직원이 없습니다. 먼저 연차를 부여하세요.</p>')+
  (left.length?form('leave_notice_send','<input type="hidden" name="round" value="2"><h3 class="gap-top">2차: 답이 없는 직원의 휴가 날짜 정하기</h3><p class="muted">1차 안내를 보내고 10일 안에 답이 없을 때 기관이 날을 정해 알립니다.</p>'+choice('직원','userId',left.map(p=>[p.user_id,name(p.user_id)+(noticeSent(p,1)?noticeSent(p,1).reply?' · 답 받음':' · 답 없음':' · 1차 안 보냄')]))+'<label>남은 연차 (시간, 비우면 지금 남은 만큼)<input type="number" name="hours" min="0.25" max="1440" step="any"></label>'+datePicker(today,left.map(p=>p.end).sort().at(-1)),'2차 안내 보내기'):'')+
  (sent.length?'<div class="row gap-top"><h3>보낸 기록</h3>'+btn('기록 CSV','leave-csv','1')+'</div>'+table(['직원','차수','보낸 때','남은 연차','읽은 때','답 / 정한 날','안내문'],sent.map(n=>[esc(name(n.user_id)),n.round+'차',date(n.sent_at),duration(n.unused_minutes),n.read_at?date(n.read_at):'읽지 않음',(n.round===2?n.dates:n.reply||[]).map(dayLabel).join(', ')||'답 없음',btn('보기','leave-notice',n.id)])):'')+
  '<p class="muted">기간은 법에 적힌 대로 계산합니다. 보내는 때를 넘겨도 막지는 않습니다. 법은 서면으로 알리게 되어 있으니, 전자 안내로 충분한지 모르겠으면 안내문을 인쇄해 서명을 받아 두세요. 법이 바뀌었을 수 있으니 처음 쓸 때 노무사나 고용노동부에 확인하세요.</p>')+'</div>';
}
function leaveNoticeSheet(n){
 const l=orgSettingsNow().letterhead||{},two=n.round===2;
 return '<article class="doc-print-sheet"><div class="ds-letterhead">'+orgLogoHtml(48)+'<h2>'+(two?'연차휴가 사용 시기 지정 통보서':'연차휴가 사용 촉구서')+'</h2></div>'+
  kv([['받는 사람',sheetWho(n.user_id)],['소속',sheetDept(n.user_id)],['남은 연차',noticeDays(n.unused_minutes)],['쓸 수 있는 마지막 날',n.period_end]])+
  '<div class="ds-body notice-text"><p>'+(two?'연차휴가를 언제 쓸지 알려 주지 않아, 근로기준법 제61조에 따라 기관이 아래 날짜로 정해 알립니다.':'근로기준법 제61조에 따라 남은 연차휴가를 알립니다. 이 안내를 받은 날부터 10일 안에 쓸 날을 정해 기관에 알려 주세요.')+'</p>'+
  (two?'<p><strong>휴가 날짜: '+esc(n.dates.map(sheetText).join(', '))+'</strong></p>':'<p>쓸 날: '+(n.reply?'<strong>'+esc(n.reply.map(sheetText).join(', '))+'</strong> ('+date(n.replied_at)+'에 답함)':'________________________________')+'</p>')+
  '<p>'+esc(sheetText(n.period_end))+'까지 쓰지 않은 연차휴가는 없어지고, 기관은 보상하지 않을 수 있습니다.</p></div><div class="ds-ask"><p>'+esc(sheetDay(n.sent_at))+'</p></div><div class="ds-sender"><strong>'+esc(l.sender||data.organization?.name)+'</strong></div>'+
  '<p class="ds-fine">보낸 사람 '+esc(name(n.sent_by))+' · 보낸 때 '+date(n.sent_at)+' · 읽은 때 '+(n.read_at?date(n.read_at):'읽지 않음')+'</p><p class="ds-signer book-sign">위 내용을 받았습니다. &nbsp; 받은 사람 <strong>'+esc(name(n.user_id))+'</strong> (서명)</p></article>';
}
async function openLeaveNotice(id){
 const n=noticeRows().find(x=>x.id===id);if(!n)return;const mine=n.user_id===data.user.id;
 if(mine&&!n.read_at)try{await api({action:'leave_notice_read',id});n.read_at=new Date().toISOString()}catch(e){say(e.message);return}
 const dialog=document.createElement('dialog');dialog.className='document-preview';dialog.setAttribute('aria-label',n.round+'차 연차 안내');
 dialog.innerHTML='<div class="row no-print"><h3>'+n.round+'차 연차 안내</h3><div class="actions">'+(canReply(n)?'<button type="button" class="primary" data-notice-reply>쓸 날 알리기</button>':'')+'<button type="button" data-notice-print>인쇄 / PDF</button><button type="button" data-notice-close>닫기</button></div></div>'+leaveNoticeSheet(n);
 document.body.appendChild(dialog);
 dialog.addEventListener('click',e=>{const d=e.target.closest('button')?.dataset;if(!d)return;if('noticePrint'in d)printDawithDocument();else dialog.close();if('noticeReply'in d){show('hr');main.querySelector('[data-leave-mine]')?.scrollIntoView({block:'start'})}});
 dialog.addEventListener('close',()=>{dialog.remove();if(mine&&tab==='home')render()});dialog.showModal();
}
function leaveNoticeCsv(){
 const safe=v=>'"'+(/^\s*[=+@-]/.test(v)?"'":'')+String(v??'').replaceAll('"','""')+'"';
 const rows=[['직원','연차 연도','차수','보낸 때','보낸 사람','남은 연차(분)','쓸 수 있는 마지막 날','읽은 때','직원이 답한 날짜','답한 때','기관이 정한 날짜'],...noticeRows().map(n=>[name(n.user_id),n.year,n.round,date(n.sent_at),name(n.sent_by),n.unused_minutes,n.period_end,n.read_at?date(n.read_at):'',(n.reply||[]).join(' '),n.replied_at?date(n.replied_at):'',n.dates.join(' ')])];
 saveFile('연차촉진기록_'+koreaToday()+'.csv','\ufeff'+rows.map(r=>r.map(safe).join(',')).join('\r\n'),'text/csv;charset=utf-8');
}

function peopleSubmit(b,form){
 if(b.action==='stamp_save'){if(!stampDraft)say('도장 그림을 먼저 고르세요.');else action({action:b.action,image:stampDraft});return true}
 if(b.action==='certificate_submit'){
  action(withCoop({action:b.action,kind:b.kind,userId:b.userId||'',hireDate:b.hireDate||'',endDate:b.endDate||'',duty:b.duty.trim(),purpose:b.purpose,submitTo:b.submitTo.trim(),showPosition:!!b.showPosition,approvers:approversOf(b)},form));return true}
 if(b.action==='leave_notice_reply'){const dates=JSON.parse(b.dates);if(!dates.length)say('쉴 날을 하나 이상 넣으세요.');else action({action:b.action,id:b.id,dates});return true}
 if(b.action==='leave_notice_send'){
  let rows;
  if(b.round==='1')rows=Object.keys(b).filter(k=>k.startsWith('pick:')).map(k=>{const userId=k.slice(5);return {userId,minutes:Math.round(Number(b['hours:'+userId])*60)}});
  else{const dates=JSON.parse(b.dates),p=data.modules.leaveNotices.periods.find(x=>x.user_id===b.userId);if(!dates.length){say('쉴 날을 하나 이상 넣으세요.');return true}
   if(dates.some(x=>x>p.end)){say(name(b.userId)+'님은 '+p.end+'까지만 쓸 수 있습니다. 날짜를 다시 고르세요.');return true}rows=[{userId:b.userId,minutes:b.hours?Math.round(Number(b.hours)*60):noticeRemaining(b.userId,p.year),dates}]}
  if(!rows.length){say('안내를 받을 직원을 고르세요.');return true}
  if(confirm(rows.map(r=>name(r.userId)).join(', ')+'님에게 '+b.round+'차 안내를 보낼까요? 보낸 기록은 지울 수 없습니다.'))action({action:b.action,round:Number(b.round),rows});
  return true;
 }
 return false;
}
document.addEventListener('change',e=>{if(e.target.dataset&&'stampFile'in e.target.dataset)void stampPick(e.target)});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
 if('stampRemove'in d){if(confirm('도장을 뺄까요? 다음 결재부터 이름 도장이 찍힙니다.'))void action({action:'stamp_save',image:''})}
 else if(d.leaveNotice)void openLeaveNotice(d.leaveNotice);
 else if(d.leavePromote){show('hr');const box=main.querySelector('[data-leave-promote]');if(box){box.querySelector('details').open=true;box.scrollIntoView({block:'start'})}}
 else if('leaveCsv'in d)leaveNoticeCsv();
 else if('dateAdd'in d||d.dateRemove){
  const box=b.closest('[data-dates]'),list=JSON.parse(box.querySelector('[name=dates]').value);
  if(d.dateRemove){datesSet(box,list.filter(x=>x!==d.dateRemove));return}
  const input=box.querySelector('[data-date-input]');
  if(!input.value){say('날짜를 먼저 고르세요.');return}if(!input.reportValidity())return;
  if(!list.includes(input.value))datesSet(box,[...list,input.value]);input.value='';input.focus();
 }
});
