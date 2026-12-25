/* 공용 일정: 기관 일정, 휴가, 근무표, 쉬는 날을 한 달력에서 본다. */
let calMonth='',calData=null,calTurn=0,calEditing=null;
const calShift=(month,n)=>new Date(Date.UTC(+month.slice(0,4),+month.slice(5)-1+n,1)).toISOString().slice(0,7);
function calRange(month){const from=mondayOf(month+'-01'),last=dayAdd(calShift(month,1)+'-01',-1);return {from,to:dayAdd(mondayOf(last),6),last}}
function renderCalendar(box){
 calMonth||=koreaToday().slice(0,7);
 if(calData&&calData.org!==org){calData=null;calEditing=null}
 box.innerHTML='<div class="home-top"><div><h1>일정</h1><p>기관 일정'+(orgModuleOn('hr')?', 휴가, 근무표':'')+', 쉬는 날을 함께 봅니다.</p></div></div><section class="panel" data-calendar></section>'+
  '<details class="panel work-details" data-calendar-edit'+(calEditing?' open':'')+'><summary>'+(calEditing?'일정 고치기':'일정 넣기')+'</summary>'+calForm()+'</details>';
 calPaint();void calLoad();
}
function calForm(){
 const x=calEditing||{},day=x.start_date||(calMonth===koreaToday().slice(0,7)?koreaToday():calMonth+'-01');
 return '<form class="workform" data-action="calendar_save"><label>일정 이름<input name="title" maxlength="80" required placeholder="예: 전체 직원회의" value="'+esc(x.title||'')+'"></label><div class="form-grid"><label>시작일<input type="date" name="startDate" required value="'+day+'"></label><label>끝나는 날 (하루면 비움)<input type="date" name="endDate" value="'+(x.end_date&&x.end_date!==x.start_date?x.end_date:'')+'"></label>'+
  '<label>시작 시각 (선택)<input type="time" name="startTime" value="'+esc(x.start_time||'')+'"></label><label>끝나는 시각 (선택)<input type="time" name="endTime" value="'+esc(x.end_time||'')+'"></label><label>장소 (선택)<input name="place" maxlength="80" value="'+esc(x.place||'')+'"></label></div>'+
  '<p class="muted">모든 직원이 봅니다. 이용자 이름이나 상담 내용은 적지 마세요.</p><div class="actions"><button class="primary">'+(calEditing?'고친 내용 저장':'일정 저장')+'</button>'+(calEditing?'<button type="button" data-cal-cancel>고치지 않기</button><button type="button" class="danger" data-cal-delete>일정 삭제</button>':'')+'</div></form>';
}
// 하루에 보일 항목: [종류, 글, 일정 자료]. 여러 날 일정은 날마다 나온다.
function calItems(day){
 const r=calData,out=[],hhmm=x=>x.slice(11,16);
 for(const h of r.holidays)if(h.date===day)out.push(['off',h.name]);
 for(const e of r.events)if(e.start_date<=day&&e.end_date>=day)out.push(['event',(e.start_time&&e.start_date===day?e.start_time+' ':'')+e.title,e]);
 for(const l of r.leaves)if(l.start.slice(0,10)<=day&&l.end.slice(0,10)>=day&&!(l.end.slice(0,10)===day&&hhmm(l.end)==='00:00'&&l.start.slice(0,10)<day)){
  const w=orgSettingsNow().workHours,full=l.start.slice(0,10)<day||hhmm(l.start)<=w.start&&(l.end.slice(0,10)>day||hhmm(l.end)>=w.end);
  out.push(['leave',name(l.user_id)+' 휴가'+(full?'':' '+hhmm(l.start)+'~'+hhmm(l.end))]);
 }
 for(const s of orgSettingsNow().shifts||[]){const who=r.roster.filter(x=>x.work_date===day&&x.shift_id===s.id).map(x=>name(x.user_id));if(who.length)out.push(['shift',s.name+' '+who.join(', ')])}
 return out;
}
function calPaint(){
 const box=main.querySelector('[data-calendar]');if(!box)return;
 const {from,last}=calRange(calMonth),today=koreaToday();
 const top='<div class="row roster-head"><h2>'+Number(calMonth.slice(0,4))+'년 '+Number(calMonth.slice(5))+'월</h2><div class="actions">'+btn('이전 달','cal-move','-1')+btn('이번 달','cal-move','0')+btn('다음 달','cal-move','1')+'</div></div>';
 if(!calData||calData.month!==calMonth){box.innerHTML=top+'<p class="muted" role="status">일정을 불러오는 중입니다.</p>';return}
 const words={off:'쉬는 날',event:'일정',leave:'휴가',shift:'근무'};
 const cells=Array.from({length:Math.ceil((Date.parse(calRange(calMonth).to)-Date.parse(from))/864e5)+1},(_,i)=>dayAdd(from,i)).map((day,i)=>{
  const items=calItems(day),out=!day.startsWith(calMonth);
  return '<li class="cal-day'+(out?' out':'')+(items.length?'':' blank')+(i%7>4||items.some(x=>x[0]==='off')?' off':'')+(day===today?' today':'')+'"><h3><span>'+Number(day.slice(8))+'</span><span class="cal-week">'+weekDayNames[i%7]+'</span>'+(day===today?'<small>오늘</small>':'')+'</h3>'+
   (items.length?'<ul>'+items.map(([kind,text,e])=>'<li class="'+kind+'"><span class="sr-only">'+words[kind]+' </span>'+(e?'<button type="button" data-cal-event="'+esc(e.id)+'">'+esc(text)+'</button>':esc(text))+'</li>').join('')+'</ul>':'')+
   '<button type="button" class="cal-add" data-cal-day="'+day+'" aria-label="'+dayLabel(day)+'에 일정 넣기">+</button></li>'}).join('');
 box.innerHTML=top+'<div class="cal-names" aria-hidden="true">'+weekDayNames.map(x=>'<span>'+x+'</span>').join('')+'</div><ol class="cal">'+cells+'</ol>'+
  (calData.events.length||calData.leaves.length||calData.roster.length||calData.holidays.length?'':'<p class="empty">이 달에는 등록된 일정이 없습니다.</p>')+
  (orgModuleOn('hr')&&!orgSettingsNow().calendar?.shareLeave?'<p class="muted">'+(data.role==='admin'?'다른 직원의 휴가는 관리자에게만 보입니다. 모두에게 보이려면 기관 설정의 근무 규칙에서 바꾸세요.':'휴가는 내 것만 보입니다.')+'</p>':'');
}
async function calLoad(){
 const turn=++calTurn,forOrg=org,month=calMonth,{from,to}=calRange(month);
 try{const r=await api({action:'calendar_read',from,to});if(turn===calTurn&&org===forOrg){calData={...r,month,org:forOrg};calPaint()}}
 catch(e){const box=main.querySelector('[data-calendar]');if(turn===calTurn&&box)box.innerHTML='<h2>일정</h2><p class="notice">'+esc(e.message)+'</p>'+btn('다시 불러오기','cal-move','0')}
}
function calEditor(){const box=main.querySelector('[data-calendar-edit]');box.innerHTML='<summary>'+(calEditing?'일정 고치기':'일정 넣기')+'</summary>'+calForm();return box}
// 다른 직원이 먼저 바꿨으면 지금 내용을 다시 불러와 고치게 한다.
async function calConflict(){const id=calEditing?.id;await calLoad();calEditing=calData?.events.find(x=>x.id===id)||null;if(main.querySelector('[data-calendar-edit]'))calEditor().open=!!calEditing}
function calDetail(x){
 const dialog=document.createElement('dialog');dialog.className='cal-detail';dialog.setAttribute('aria-label','일정 내용');
 const when=(day,time)=>dayLabel(day)+(time?' '+time:'');
 dialog.innerHTML='<h3>'+esc(x.title)+'</h3><dl>'+[['때',when(x.start_date,x.start_time)+(x.end_date!==x.start_date?' ~ '+when(x.end_date,x.end_time):x.end_time?' ~ '+x.end_time:'')],['장소',x.place],['올린 사람',name(x.created_by)]].filter(r=>r[1]).map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl><div class="actions"><button type="button" class="primary">닫기</button></div>';
 document.body.appendChild(dialog);dialog.querySelector('button').onclick=()=>dialog.close();dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();
}
function calendarSubmit(b){
 if(b.action!=='calendar_save')return false;
 if(b.endDate&&b.endDate<b.startDate){say('끝나는 날을 시작일보다 뒤로 넣으세요.');return true}
 const request={...b,...(calEditing?{id:calEditing.id,version:calEditing.version}:{})};
 action(request);return true;
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
 if(d.calMove){calMonth=d.calMove==='0'?koreaToday().slice(0,7):calShift(calMonth,Number(d.calMove));calPaint();void calLoad();main.querySelector('[data-cal-move="'+d.calMove+'"]')?.focus()}
 else if(d.calDay){const editing=calEditing;calEditing=null;const box=editing?calEditor():main.querySelector('[data-calendar-edit]');box.open=true;const f=box.querySelector('form');f.elements.startDate.value=d.calDay;box.scrollIntoView({block:'start'});f.elements.title.focus({preventScroll:true})}
 else if(d.calEvent){
  const x=calData.events.find(y=>y.id===d.calEvent);if(!x)return;
  if(x.created_by!==data.user.id&&data.role!=='admin'){calDetail(x);return}
  calEditing=x;const box=calEditor();box.open=true;box.scrollIntoView({block:'start'});box.querySelector('[name=title]').focus({preventScroll:true});
 }
 else if('calCancel'in d){calEditing=null;calEditor().open=false}
 else if('calDelete'in d){if(!confirm('"'+calEditing.title+'" 일정을 지울까요?'))return;const {id,version}=calEditing;void action({action:'calendar_delete',id,version})}
});
