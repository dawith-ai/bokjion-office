/* 휴가 종류와 승인된 휴가의 취소. */
const leaveKinds=()=>orgSettingsNow().leaveTypes||[];
const payWords={paid:'유급',unpaid:'무급'};
const leaveName=x=>x.leave_name||'연차';
const leaveState=x=>x.cancel_status==='approved'?'<span class="status withdrawn">취소됨</span>':tag(x.status)+(x.cancel_status==='pending'?'<br><small class="muted">취소 결재 중</small>':'');
const leaveKindField=()=>leaveKinds().length?'<label>휴가 종류<select name="leaveType"><option value="">연차 (반차 포함)</option>'+leaveKinds().map(k=>'<option value="'+esc(k.id)+'">'+esc(k.name)+'</option>').join('')+'</select></label><p class="muted" data-leave-kind aria-live="polite"></p>':'';
const ownDay=()=>{const {start,end,breakMinutes}=workDefaults();return Math.max(1,clockMinutes(end)-clockMinutes(start)-breakMinutes)};
const dayCount=min=>+(min/ownDay()).toFixed(2)+'일';
function leaveKindNote(f){
 const note=f.querySelector('[data-leave-kind]'),k=leaveKinds().find(x=>x.id===f.elements.leaveType?.value);if(!note)return;
 if(!k){note.textContent='';return}
 const day=f.elements.workDate.value||koreaToday(),hire=hireBasis()&&data.modules.hrAdvanced?.leaveHires?.find(h=>h.user_id===data.user.id)?.hire_date;
 const yearAt=d=>Number(d.slice(0,4))-(hire&&d.slice(5)<hire.slice(5)?1:0),year=yearAt(day);
 const used=sum(data.modules.hr.filter(x=>x.user_id===data.user.id&&x.type==='leave'&&(x.leave_type===k.id||x.leave_name===k.name)&&['pending','approved'].includes(x.status)&&x.cancel_status!=='approved'&&yearAt(x.work_date)===year).map(x=>Math.min(x.minutes,ownDay())));
 note.textContent=['연차에서 빠지지 않습니다.',payWords[k.pay]&&payWords[k.pay]+' 휴가입니다.',k.limitDays?'1년에 '+k.limitDays+'일까지 쓸 수 있고, '+year+'년에 '+dayCount(used)+'을 썼습니다(결재 중 포함).':'',k.note].filter(Boolean).join(' ');
}
// 연차가 아닌 휴가를 그해에 얼마나 썼는지. 관리자는 모두, 직원은 자기 것만 받는다.
function leaveUsePanel(year){
 const rows=new Map(),hires=new Map(hireBasis()?(data.modules.hrAdvanced?.leaveHires||[]).map(h=>[h.user_id,h.hire_date]):[]);
 const own=x=>{const hire=hires.get(x.user_id);return Number(x.work_date.slice(0,4))-(hire&&x.work_date.slice(5)<hire.slice(5)?1:0)===leaveYearFor(x.user_id,Number(year))};
 for(const x of data.modules.hr)if(x.type==='leave'&&x.leave_name&&x.cancel_status!=='approved'&&own(x)&&(data.role==='admin'||x.user_id===data.user.id)&&['pending','approved'].includes(x.status)){
  const key=x.user_id+'\n'+x.leave_name,r=rows.get(key)||{user:x.user_id,name:x.leave_name,pay:x.leave_pay,approved:0,pending:0,days:new Set()};
  r[x.status]+=x.minutes;r.days.add(x.work_date);rows.set(key,r);
 }
 return !rows.size?'':'<section class="panel"><h2>'+(hireBasis()?'연차 외 휴가 (입사일 기준)':esc(year)+'년 연차 외 휴가')+'</h2>'+table(['직원','종류','승인','결재 대기','날짜 수'],[...rows.values()].sort((a,b)=>name(a.user).localeCompare(name(b.user),'ko')||a.name.localeCompare(b.name,'ko')).map(r=>[esc(name(r.user)),esc(r.name)+(payWords[r.pay]?' · '+payWords[r.pay]:''),duration(r.approved),duration(r.pending),r.days.size+'일']))+'<p class="muted">'+(hireBasis()?'입사일부터 1년 동안 쉰 날로 셉니다. 입사일이 없는 직원은 1월 1일부터 셉니다.':'1월 1일부터 12월 31일까지 쉰 날로 셉니다.')+' 연차 잔액에서는 빠지지 않습니다.</p></section>';
}

// ---- 취소 ----
let cancelPick='';
function cancellable(){
 const groups=new Map();
 for(const x of data.modules.hr)if(x.user_id===data.user.id&&x.type==='leave'&&x.status==='approved'&&!x.cancel_status)groups.set(x.doc_id,[...(groups.get(x.doc_id)||[]),x]);
 return [...groups].map(([id,days])=>({id,days:days.sort((a,b)=>a.work_date<b.work_date?-1:1)})).sort((a,b)=>a.days[0].work_date<b.days[0].work_date?1:-1);
}
function cancelDays(id){
 const days=cancellable().find(x=>x.id===id)?.days||[],today=koreaToday(),past=days.every(x=>x.work_date<today);
 return days.length?'<fieldset><legend>취소할 날</legend>'+days.map(x=>'<label class="check-name"><input type="checkbox" name="cancel:'+esc(x.id)+'"'+(past||x.work_date>=today?' checked':'')+'> '+esc(dayLabel(x.work_date))+' <span class="muted">'+esc(x.start.slice(11))+'~'+esc(x.end.slice(11))+' · '+duration(x.minutes)+'</span></label>').join('')+(days.some(x=>x.work_date<today)?'<p class="muted">지난 날은 쉬지 않고 실제로 출근했을 때만 고르세요.</p>':'')+'</fieldset>':'';
}
function leaveCancelPanel(){
 const list=cancellable();if(!list.length)return '';
 const pick=list.some(x=>x.id===cancelPick)?cancelPick:list.length===1?list[0].id:'';
 return '<div data-leave-cancel-panel>'+boxDetails('승인된 휴가 취소 신청',form('leave_cancel','<p class="muted">일정이 바뀌어 쉬지 않게 된 날을 되돌립니다. 결재가 끝나면 연차도 돌아옵니다.</p>'+
  choice('취소할 휴가','docId',list.map(({id,days})=>[id,leaveName(days[0])+' · '+dayLabel(days[0].work_date)+(days.length>1?' ~ '+dayLabel(days.at(-1).work_date)+' ('+days.length+'일)':'')]),true,pick)+
  '<div data-cancel-days>'+cancelDays(pick)+'</div>'+area('취소 사유','reason')+approverFields(),'취소 결재 요청'))+'</div>';
}
// 휴가 신청서를 열었을 때 취소 상태를 알리고, 본인이면 취소로 안내한다.
function leaveDocNote(rows){
 const gone=rows.filter(x=>x.cancel_status==='approved'),wait=rows.filter(x=>x.cancel_status==='pending'),list=xs=>xs.map(x=>dayLabel(x.work_date)).join(', '),link=x=>docLink(x.cancel_doc,'취소 신청서');
 return (gone.length?'<p class="notice"><strong>취소된 휴가입니다:</strong> '+esc(list(gone))+' '+link(gone[0])+'</p>':'')+(wait.length?'<p class="notice"><strong>취소 결재 중입니다:</strong> '+esc(list(wait))+' '+link(wait[0])+'</p>':'');
}
const leaveCancelButton=rows=>rows.some(x=>x.user_id===data.user.id&&x.type==='leave'&&x.status==='approved'&&!x.cancel_status)?btn('휴가 취소 신청','leave-cancel',rows[0].doc_id):'';
document.addEventListener('change',e=>{
 const f=e.target.form;if(!f?.dataset)return;
 if(f.dataset.action==='leave_cancel'&&e.target.name==='docId')f.querySelector('[data-cancel-days]').innerHTML=cancelDays(e.target.value);
 if(f.dataset.action==='hr_submit'&&['leaveType','workDate'].includes(e.target.name)){leaveKindNote(f);if(e.target.name==='leaveType'&&f.elements.endDate)void leaveSpan(f)}
});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||busy||!('leaveCancel'in b.dataset))return;
 cancelPick=b.dataset.leaveCancel;show('hr');cancelPick='';
 const box=main.querySelector('[data-leave-cancel-panel] details');if(!box)return;
 box.open=true;box.scrollIntoView?.({block:'start'});box.querySelector('select').focus({preventScroll:true});
});
