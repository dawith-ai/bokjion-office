/* 근무 규칙 설정(기관 설정의 한 탭)과 교대 근무표. */
const weekDayNames=['월','화','수','목','금','토','일'];
const ruleTimes=(prefix,x={})=>'<label>시작<input type="time" name="'+prefix+'start" value="'+esc(x.start||'')+'"></label><label>끝<input type="time" name="'+prefix+'end" value="'+esc(x.end||'')+'"></label><label>휴게시간(분)<input type="number" name="'+prefix+'break" min="0" max="720" step="1" inputmode="numeric" value="'+esc(x.breakMinutes??60)+'"></label>';
const hoursText=n=>Math.floor(n/60)+'시간'+(n%60?' '+n%60+'분':'');
const shiftSpan=s=>{const n=clockMinutes(s.end)-clockMinutes(s.start);return n>0?n:n+1440};
const shiftMinutes=s=>shiftSpan(s)-s.breakMinutes;

function orgWorkTab(s){
 const w=s.workHours,active=data.members.filter(m=>m.role!=='retired'),l=s.workLimit,r=s.leaveRule;
 const shiftRow=(x,i)=>'<fieldset class="rule-row"><legend>'+(x?esc(x.name):'새 근무조')+'</legend><input type="hidden" name="shiftId'+i+'" value="'+esc(x?.id||'')+'"><div class="form-grid"><label>이름<input name="shiftName'+i+'" maxlength="10" placeholder="예: 야간" value="'+esc(x?.name||'')+'"></label>'+ruleTimes('shift'+i,x||undefined)+'</div>'+(x?'<p class="muted">근무 '+hoursText(shiftMinutes(x))+(clockMinutes(x.end)<=clockMinutes(x.start)?', 다음 날 끝남':'')+'</p>':'')+'</fieldset>';
 const kindRow=(x,i)=>'<fieldset class="rule-row"><legend>'+(x?esc(x.name):'새 휴가 종류')+'</legend><input type="hidden" name="kindId'+i+'" value="'+esc(x?.id||'')+'"><div class="form-grid"><label>이름<input name="kindName'+i+'" maxlength="20" placeholder="예: 장기근속휴가" value="'+esc(x?.name||'')+'"></label><label>1년 한도(일)<input type="number" name="kindLimit'+i+'" min="0" max="366" step="0.5" inputmode="decimal" value="'+esc(x?.limitDays||'')+'" placeholder="한도 없음"></label><label>급여<select name="kindPay'+i+'">'+[['','적지 않음'],['paid','유급'],['unpaid','무급']].map(([v,t])=>orgOption(v,t,(x?.pay||'')===v)).join('')+'</select></label><label>신청할 때 보일 안내<input name="kindNote'+i+'" maxlength="100" placeholder="예: 3일 넘으면 진단서를 보여 주세요" value="'+esc(x?.note||'')+'"></label></div></fieldset>';
 const people=active.filter(m=>!s.shiftWorkers.includes(m.user_id));
 const ownRow=(x,i)=>'<fieldset class="rule-row"><legend>'+(x?esc(name(x.userId)):'직원 추가')+'</legend><div class="form-grid"><label>직원<select name="own'+i+'user">'+orgOption('',x?'기관 근무시간으로 되돌리기':'고르세요',!x)+people.map(m=>orgOption(m.user_id,memberLabel(m.user_id),m.user_id===x?.userId)).join('')+'</select></label>'+ruleTimes('own'+i,x||w)+'</div><div class="rule-days" role="group" aria-label="근무하는 요일">'+weekDayNames.map((d,k)=>'<label><input type="checkbox" name="own'+i+'day'+(k+1)+'"'+((x?x.days:[1,2,3,4,5]).includes(k+1)?' checked':'')+'>'+d+'</label>').join('')+'</div></fieldset>';
 const own=s.memberHours.filter(x=>people.some(m=>m.user_id===x.userId));
 return orgPanel('기관 근무시간','대부분의 직원이 일하는 시각입니다. 휴가와 초과근무 신청서에 미리 채워집니다.','workHours',
  '<div class="form-grid"><label>근무 시작<input type="time" name="start" required value="'+esc(w.start)+'"></label><label>근무 끝<input type="time" name="end" required value="'+esc(w.end)+'"></label><label>휴게시간(분)<input type="number" name="breakMinutes" min="0" max="240" step="1" inputmode="numeric" required value="'+esc(w.breakMinutes)+'"></label></div>','근무시간 저장')+
 orgPanel('직원별 근무시간','시간제이거나 요일이 다른 직원만 넣으세요. 주간 근무시간과 연차를 이 시간으로 계산합니다.','memberHours',
  own.map(ownRow).join('')+ownRow(null,own.length)+'<p class="muted">시간제 직원의 연차는 근무시간에 비례합니다. 1주 15시간 미만이면 0일로 계산합니다.</p>','직원별 시간 저장')+
 orgPanel('쉬는 날','공휴일과 기관이 정한 휴무일입니다. 이 날은 정해진 근무가 없는 것으로 봅니다. 교대 근무자는 근무표를 따릅니다.','holidays',
  '<label>한 줄에 하루씩<textarea name="holidays" rows="6" placeholder="2027-01-01 새해 첫날&#10;2027-05-03 개관기념일">'+esc(s.holidays.map(x=>x.date+' '+x.name).join('\n'))+'</textarea></label>'+holidayFill(),'쉬는 날 저장')+
 orgPanel('주간 근무 한도','한 주 근무가 한도에 가까워지면 홈과 초과근무 신청서에 알립니다. 신청을 막지는 않습니다.','workLimit',
  orgCheck('on','주간 한도를 알립니다',l.on,'직원 5명 미만 기관에는 1주 52시간 한도가 적용되지 않아 꺼도 됩니다.')+'<div class="form-grid"><label>한도(시간)<input type="number" name="hours" min="10" max="52" step="1" inputmode="numeric" required value="'+esc(l.hours)+'"></label><label>몇 시간 전부터 알릴지<input type="number" name="warnHours" min="0" max="12" step="1" inputmode="numeric" required value="'+esc(l.warnHours)+'"></label></div>','주간 한도 저장')+
 orgPanel('연차 기준','입사일로 연차를 계산할 때 씁니다. 이미 부여한 일수는 그대로 둡니다.','leaveRule',
  '<fieldset><legend>한 해를 세는 기준</legend>'+[['fiscal','1월 1일 기준','모든 직원의 연차를 1월 1일에 함께 관리합니다.'],['hire','입사일 기준','직원마다 입사한 날부터 1년씩 관리합니다. 입사일을 저장한 직원에게만 적용됩니다.']].map(([v,t,h])=>'<p><label class="rule-radio"><input type="radio" name="basis" value="'+v+'"'+(r.basis===v?' checked':'')+'>'+t+'</label><span class="muted">'+h+'</span></p>').join('')+'</fieldset><label>1년 넘게 일한 직원에게 더 주는 날(일)<input type="number" name="extraDays" min="0" max="15" step="0.5" inputmode="decimal" required value="'+esc(r.extraDays)+'"></label><p class="notice">연도 중간에 기준을 바꾸면 이미 쓴 연차가 다른 해로 셀 수 있습니다. 바꾼 뒤 연차 잔액을 확인하세요.</p>','연차 기준 저장')+
 orgPanel('휴가 종류','연차를 깎지 않는 휴가입니다. 기관 규정에 맞게 이름과 한도를 정하세요. 휴가를 신청할 때 연차와 함께 고릅니다.','leaveTypes',
  s.leaveTypes.map(kindRow).join('')+(s.leaveTypes.length<15?kindRow(null,s.leaveTypes.length):'')+'<p class="muted">처음에 들어 있는 다섯 가지는 예시입니다. 기관 규정에 없는 것은 이름을 비워 지우세요. 이미 올린 신청서는 그대로 남습니다.</p><p class="muted">이름만 고치면 올해 쓴 날을 이어서 셉니다. 다른 휴가로 바꿀 때는 지우고 새 칸에 적으세요.</p><p class="muted">한도는 쉬는 날을 뺀 근무일로 셉니다. 출산전후휴가처럼 쉬는 날까지 세는 휴가는 한도를 비우고 결재할 때 기간을 확인하세요. 한 번에 120일까지 신청하므로 더 긴 휴직은 나눠 올립니다.</p>','휴가 종류 저장')+
 orgPanel('교대 근무하는 직원','야간이나 주말에 돌아가며 일하는 직원입니다. 근무표에 적은 날만 근무로 셉니다. 연차는 기관 근무시간으로 계산하니 시간제라면 직접 고쳐 주세요.','shiftWorkers',
  '<fieldset><legend>직원 고르기</legend>'+active.map(m=>orgCheck('shift:'+m.user_id,memberLabel(m.user_id),s.shiftWorkers.includes(m.user_id))).join('')+'</fieldset>','교대 직원 저장')+
 orgPanel('근무조','주간, 야간처럼 근무표에 넣을 근무를 8개까지 정합니다. 끝나는 시각이 더 이르면 다음 날로 봅니다.','shifts',
  s.shifts.map(shiftRow).join('')+(s.shifts.length<8?shiftRow(null,s.shifts.length):'')+'<p class="muted">이름을 비우면 그 근무조를 지웁니다.</p>','근무조 저장')+
 orgPanel('일정표에 휴가 보이기','승인된 휴가를 일정 화면에서 다른 직원에게도 보일지 정합니다. 켜도 이름과 시간만 보이고 사유는 나오지 않습니다.','calendar',
  orgCheck('shareLeave','모든 직원에게 서로의 휴가를 보입니다',s.calendar?.shareLeave,'끄면 본인과 기관 관리자만 봅니다.'),'일정 설정 저장')+
 (s.shifts.length&&s.shiftWorkers.length?'<p>근무조를 정했습니다. '+btn('근무표 짜기','roster-open','1','primary')+'</p>':'');
}
// 폼 값을 서버가 받는 모양으로 바꾼다. 이 파일이 맡지 않는 칸이면 undefined.
function workRuleValue(b){
 const rows=(prefix,make)=>{const out=[];for(let i=0;prefix+i+(prefix==='own'?'user':'')in b;i++){const x=make(i);if(x)out.push(x)}return out};
 if(b.section==='shifts')return rows('shiftName',i=>b['shiftName'+i].trim()&&{id:b['shiftId'+i]||'s'+Date.now().toString(36)+i,name:b['shiftName'+i].trim(),start:b['shift'+i+'start'],end:b['shift'+i+'end'],breakMinutes:Number(b['shift'+i+'break'])});
 if(b.section==='leaveTypes')return rows('kindName',i=>b['kindName'+i].trim()&&{id:b['kindId'+i]||'k'+Date.now().toString(36)+i,name:b['kindName'+i].trim(),pay:b['kindPay'+i],limitDays:Number(b['kindLimit'+i]||0),note:b['kindNote'+i].trim()});
 if(b.section==='memberHours'){
  // 교대 근무자는 화면에 나오지 않으므로 전에 정한 시간을 그대로 둔다.
  const s=orgSettingsNow(),kept=s.memberHours.filter(x=>s.shiftWorkers.includes(x.userId)&&data.members.some(m=>m.user_id===x.userId&&m.role!=='retired'));
  return rows('own',i=>b['own'+i+'user']&&{userId:b['own'+i+'user'],days:[1,2,3,4,5,6,7].filter(d=>b['own'+i+'day'+d]),start:b['own'+i+'start'],end:b['own'+i+'end'],breakMinutes:Number(b['own'+i+'break'])}).concat(kept);
 }
 if(b.section==='holidays')return String(b.holidays||'').split('\n').map(x=>x.trim()).filter(Boolean).map(x=>{const m=/^(\d{4})[-.\/]\s*(\d{1,2})[-.\/]\s*(\d{1,2})\.?\s*(.*)$/.exec(x);return m?{date:m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0'),name:m[4].trim()||'휴무'}:{date:x,name:''}});
 if(b.section==='workLimit')return {on:!!b.on,hours:Number(b.hours),warnHours:Number(b.warnHours)};
 if(b.section==='calendar')return {shareLeave:!!b.shareLeave};
 if(b.section==='leaveRule')return {basis:b.basis,extraDays:Number(b.extraDays)};
}
function workRuleProblem(section,value){
 const twice=xs=>new Set(xs).size!==xs.length;
 if(section==='shifts'){
  if(value.some(x=>!x.start||!x.end))return '근무조의 시작과 끝 시각을 넣으세요.';
  if(value.some(x=>shiftMinutes(x)<30))return '휴게시간이 근무시간보다 깁니다.';
  if(twice(value.map(x=>x.name)))return '같은 이름의 근무조가 있습니다.';
 }
 if(section==='memberHours'){
  if(value.some(x=>!x.days.length))return '근무하는 요일을 하나 이상 고르세요.';
  if(value.some(x=>!x.start||!x.end||clockMinutes(x.end)<=clockMinutes(x.start)))return '끝나는 시각을 시작 시각보다 늦게 넣으세요. 밤을 넘기는 직원은 교대 근무로 지정하세요.';
  if(value.some(x=>shiftMinutes(x)<30))return '휴게시간이 근무시간보다 깁니다.';
  if(twice(value.map(x=>x.userId)))return '같은 직원이 두 번 들어 있습니다.';
 }
 if(section==='holidays'){
  const wrong=value.find(x=>!x.name||!/^\d{4}-\d\d-\d\d$/.test(x.date)||new Date(x.date+'T00:00:00Z').toJSON()?.slice(0,10)!==x.date);
  if(wrong)return '날짜를 읽지 못했습니다: '+wrong.date+'. 2027-01-01 새해 첫날처럼 적어 주세요.';
  if(twice(value.map(x=>x.date)))return '같은 날짜가 두 번 있습니다.';
 }
 if(section==='leaveTypes'){
  if(value.some(x=>/연차/.test(x.name)))return '연차는 따로 계산합니다. 다른 이름을 넣어 주세요.';
  if(twice(value.map(x=>x.name.replace(/\s/g,''))))return '같은 이름의 휴가 종류가 있습니다.';
 }
 if(section==='workLimit'&&value.warnHours>=value.hours)return '알림 시간은 한도보다 작아야 합니다.';
 return '';
}

// ---- 근무표 ----
const dayAdd=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
const mondayOf=day=>dayAdd(day,-((new Date(day+'T00:00:00Z').getUTCDay()+6)%7));
let rosterFrom='',roster=null,rosterBusy=false;
// 아직 저장하지 않은 칸. 화면을 다시 그려도 남는다.
const rosterEdits=new Map();
const rosterStaff=()=>{const s=orgSettingsNow();return data.members.filter(m=>m.role!=='retired'&&(s.shiftWorkers||[]).includes(m.user_id)).sort((a,b)=>(b.user_id===data.user.id)-(a.user_id===data.user.id))};
const rosterCell=(id,day)=>roster.rows.find(x=>x.user_id===id&&x.work_date===day)?.shift_id||'';
const shiftOf=id=>orgSettingsNow().shifts.find(s=>s.id===id);
function rosterSection(){
 const s=orgSettingsNow();
 if(!orgModuleOn('hr')||!(s.shifts||[]).length||!rosterStaff().length)return '';
 return '<section class="panel" data-roster>'+rosterHtml()+'</section>';
}
function rosterHtml(){
 if(roster&&roster.org!==org){roster=null;rosterEdits.clear()}
 const s=orgSettingsNow(),admin=data.role==='admin',from=rosterFrom||=mondayOf(koreaToday()),days=Array.from({length:7},(_,i)=>dayAdd(from,i));
 const top='<div class="row roster-head"><h2>근무표</h2><div class="actions">'+btn('이전 주','roster-move','-7')+btn('이번 주','roster-move','0')+btn('다음 주','roster-move','7')+'</div></div><p class="muted">'+dayLabel(days[0])+' ~ '+dayLabel(days[6])+'</p>';
 if(!roster||roster.org!==org||roster.from!==from)return top+'<p class="muted" role="status">근무표를 불러오는 중입니다.</p>';
 const limit=s.workLimit.hours*60,closed=new Map(s.holidays.map(x=>[x.date,x.name])),today=koreaToday();
 const head=days.map((d,i)=>'<span class="roster-day'+(i>4||closed.has(d)?' off':'')+(d===today?' today':'')+'">'+weekDayNames[i]+'<small>'+Number(d.slice(5,7))+'/'+Number(d.slice(8))+(closed.has(d)?'<br>'+esc(closed.get(d)):'')+'</small></span>');
 const rows=rosterStaff().map(m=>{
  const sum=days.reduce((n,d)=>n+(shiftOf(rosterCell(m.user_id,d))?shiftMinutes(shiftOf(rosterCell(m.user_id,d))):0),0);
  return [esc(m.name),...days.map(d=>{const saved=rosterCell(m.user_id,d),edit=rosterEdits.get(m.user_id+' '+d),now=edit?edit.shiftId:saved;return admin?'<select data-roster-cell data-user="'+esc(m.user_id)+'" data-date="'+d+'" data-before="'+esc(edit?edit.before:saved)+'" aria-label="'+esc(m.name)+' '+dayLabel(d)+' 근무">'+orgOption('','휴무',!now)+(now&&!shiftOf(now)?orgOption(now,'지운 근무조',true):'')+s.shifts.map(x=>orgOption(x.id,x.name,x.id===now)).join('')+'</select>':now?'<strong>'+esc(shiftOf(now)?.name||'지운 근무조')+'</strong>':'<span class="muted">휴무</span>'}),hoursText(sum)+(s.workLimit.on&&sum>limit?'<br><span class="status rejected">'+s.workLimit.hours+'시간 넘음</span>':'')];
 });
 const legend='<p class="muted">'+s.shifts.map(x=>'<span class="roster-key">'+esc(x.name)+' '+x.start+'~'+x.end+'</span>').join(' ')+'</p>';
 const fill=!admin?'':'<details class="gap-top"><summary>돌아가는 순서로 채우기</summary><form data-action="roster_fill" class="workform"><p>예를 들어 야간, 휴무, 주간 순서를 고르면 끝나는 날까지 되풀이합니다. 그 기간에 있던 근무는 바뀝니다.</p><div class="form-grid">'+choice('직원','userId',rosterStaff().map(m=>[m.user_id,m.name]))+field('시작일','from','type="date" value="'+from+'"')+field('끝나는 날 (92일까지)','to','type="date" value="'+dayAdd(from,27)+'"')+'</div><fieldset><legend>순서</legend><div class="form-grid">'+Array.from({length:8},(_,i)=>'<label>'+(i+1)+'일째<select name="order'+i+'">'+orgOption('-','여기서 끝',true)+orgOption('','휴무')+s.shifts.map(x=>orgOption(x.id,x.name)).join('')+'</select></label>').join('')+'</div></fieldset>'+submit('순서대로 채우기')+'</form></details>';
 return top+'<div class="roster">'+table(['직원',...head,'합계'],rows)+'</div>'+legend+(admin?'<div class="actions"><button type="button" class="primary" data-roster-save="1">바꾼 근무 저장</button>'+btn(Number(from.slice(5,7))+'월 CSV','roster-csv','1')+'</div>':'')+fill;
}
function rosterPaint(){const box=main.querySelector('[data-roster]');if(box)box.innerHTML=rosterHtml()}
const rosterChanged=()=>[...rosterEdits.values()];
function rosterSaved(b,d){
 if(b.action==='roster_save'){rosterEdits.clear();if(d.skipped)say('다른 사람이 먼저 바꾼 '+d.skipped+'칸은 저장하지 않았습니다. 근무표를 다시 확인하세요.')}
 else for(const [key,x] of rosterEdits)if(x.userId===b.userId&&x.date>=b.from&&x.date<=b.to)rosterEdits.delete(key);
}
async function rosterLoad(){
 if(rosterBusy||!main.querySelector('[data-roster]'))return;
 const from=rosterFrom,forOrg=org;rosterBusy=true;
 try{const r=await api({action:'roster_read',from,to:dayAdd(from,6)});if(org===forOrg){roster={...r,org:forOrg};if(rosterFrom===from)rosterPaint()}}
 catch(e){const box=main.querySelector('[data-roster]');if(box)box.innerHTML='<h2>근무표</h2><p class="notice">'+esc(e.message)+'</p>'+btn('다시 불러오기','roster-move','0')}
 finally{rosterBusy=false}
 if(rosterFrom!==from)void rosterLoad();
}
function rosterSubmit(b){
 if(b.action!=='roster_fill')return b;
 const order=[];for(let i=0;i<8&&b['order'+i]!=='-';i++)order.push(b['order'+i]);
 return {action:b.action,userId:b.userId,from:b.from,to:b.to,order};
}
async function rosterCsv(){
 const month=rosterFrom.slice(0,7),from=month+'-01',to=dayAdd(new Date(Date.UTC(+month.slice(0,4),+month.slice(5),1)).toISOString().slice(0,10),-1);
 try{
  const {rows}=await api({action:'roster_read',from,to}),days=Array.from({length:Number(to.slice(8))},(_,i)=>dayAdd(from,i));
  const safe=v=>'"'+(/^\s*[=+@-]/.test(v)?"'":'')+String(v).replaceAll('"','""')+'"';
  const lines=[['직원',...days.map(d=>Number(d.slice(8))+'일 '+weekDayNames[(new Date(d+'T00:00:00Z').getUTCDay()+6)%7])],...rosterStaff().map(m=>[m.name,...days.map(d=>shiftOf(rows.find(x=>x.user_id===m.user_id&&x.work_date===d)?.shift_id)?.name||(rows.some(x=>x.user_id===m.user_id&&x.work_date===d)?'지운 근무조':'휴무'))])];
  const url=URL.createObjectURL(new Blob(['\ufeff'+lines.map(r=>r.map(safe).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='근무표_'+month+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch(e){say(e.message)}
}
document.addEventListener('change',e=>{
 const d=e.target.dataset;if(d?.rosterCell===undefined)return;
 const key=d.user+' '+d.date,shiftId=e.target.value;
 if(shiftId===d.before)rosterEdits.delete(key);else rosterEdits.set(key,{userId:d.user,date:d.date,shiftId,before:d.before});
});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
 if(d.rosterOpen){show('hr');main.querySelector('[data-roster]')?.scrollIntoView?.({block:'start'})}
 if(d.rosterMove){
  if(rosterChanged().length&&!confirm('저장하지 않은 근무가 있습니다. 버리고 넘어갈까요?'))return;
  rosterEdits.clear();rosterFrom=d.rosterMove==='0'?mondayOf(koreaToday()):dayAdd(rosterFrom,Number(d.rosterMove));roster=null;rosterPaint();void rosterLoad();
  main.querySelector('[data-roster-move="'+d.rosterMove+'"]')?.focus();
 }
 if(d.rosterCsv)void rosterCsv();
 if(d.rosterSave){
  const cells=rosterChanged();
  if(!cells.length){say('바꾼 근무가 없습니다.');return}
  void action({action:'roster_save',cells});
 }
});
