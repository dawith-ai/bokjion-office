/* 급여: 요율, 직원별 기준, 달마다 초안·확정, 급여대장, 임금명세서. 금액 계산은 모두 서버가 한다. */
let payMonth='',payData=null,payTurn=0,payEdit='',payPerson='',payFill=null,payDirty=false;
const payHour=min=>+(min/60).toFixed(2),payMin=x=>Math.round(Number(x||0)*60);
const payTitle=m=>m.slice(0,4)+'년 '+Number(m.slice(5))+'월';
const payWon=n=>Number(n).toLocaleString('ko-KR');
const payMove=(m,n)=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5)-1+n,1)).toISOString().slice(0,7);
const payRateOf=()=>payData.rates.find(x=>x.from_month===payData.rate);
const payProfilesOf=id=>payData.profiles.filter(x=>x.user_id===id);
const payProfileOf=id=>payProfilesOf(id).find(x=>x.from_month<=payData.month);
const payBusyLine='<p class="muted" role="status">급여를 불러오는 중입니다.</p>';
const payNumber=(label,n,value,attrs='')=>'<label>'+label+'<input name="'+n+'" type="number" inputmode="decimal" value="'+esc(value??'')+'" '+attrs+'></label>';
function payTodos(){
 return (data.payroll?.mine||[]).filter(x=>!x.read_at).slice(0,3).map(x=>['급여',payTitle(x.month)+' 급여명세서가 나왔습니다','지급일 '+dayLabel(x.pay_day),btn('명세서 열기','pay-mine',x.month,'primary')]);
}
function renderPayroll(box){
 const p=data.payroll||{mine:[]};payDirty=false;
 box.innerHTML='<div class="home-top"><div><h1>급여</h1><p>'+(p.manager?'달마다 초안을 만들고, 금액을 확인해 확정하면 직원이 자기 명세서를 봅니다.':'확정된 내 급여명세서입니다. 본인과 급여 담당자만 봅니다.')+'</p></div></div>'+
  (p.manager&&orgModuleOn('hr')?'<div data-payroll>'+payBusyLine+'</div>':'')+
  '<section class="panel"><h2>내 급여명세서</h2>'+(p.mine.length?'<ul class="list">'+p.mine.map(x=>'<li class="row"><div><strong>'+payTitle(x.month)+'</strong><div class="muted">지급일 '+dayLabel(x.pay_day)+(x.read_at?'':' · 아직 열지 않음')+'</div></div>'+btn('명세서 열기','pay-mine',x.month)+'</li>').join('')+'</ul>':'<p class="empty">아직 확정된 명세서가 없습니다.</p>')+'</section>';
 if(p.manager&&orgModuleOn('hr'))void payLoad();
}
async function payLoad(){
 const box=main.querySelector('[data-payroll]');if(!box)return;
 payMonth||=koreaToday().slice(0,7);const turn=++payTurn,forOrg=org;
 try{const r=await api({action:'pay_read',month:payMonth});if(turn!==payTurn||org!==forOrg||!box.isConnected)return;payData=r;payDirty=false;box.innerHTML=payHtml()}
 catch(e){if(turn===payTurn&&box.isConnected)box.innerHTML='<section class="panel"><p class="notice">'+esc(e.message)+'</p>'+btn('다시 불러오기','pay-move','0')+'</section>'}
}
const payLeave=()=>!payDirty||confirm('저장하지 않은 급여 내용이 있습니다. 버리고 넘어갈까요?');
function payHtml(){
 const r=payData,s=r.state,done=s.status==='confirmed',slips=r.people.filter(x=>x.slip),ready=r.people.filter(x=>!x.retired&&payProfileOf(x.user_id)),missing=r.people.filter(x=>!x.retired&&!payProfileOf(x.user_id)),total=k=>slips.reduce((n,x)=>n+x.slip.body[k],0),changed=slips.filter(x=>x.slip.changed),drift=slips.filter(x=>x.slip.drift),unset=slips.filter(x=>x.suggestion?.unset),waiting=slips.filter(x=>x.waiting),late=r.people.filter(x=>x.lateDrift),gone=r.people.filter(x=>x.retired&&!x.slip&&payProfileOf(x.user_id)),names=list=>list.map(x=>esc(x.name)).join(', '),editing=!done&&r.people.find(x=>x.user_id===payEdit&&x.slip);
 const steps=[['4대보험 요율',!!r.rate],['직원별 급여 기준',!missing.length&&ready.length>0],['초안 만들기',slips.length>0],['확정',done]],next=steps.findIndex(x=>!x[1]);
 return '<section class="panel"><div class="row roster-head"><h2>'+payTitle(r.month)+'</h2><div class="actions">'+btn('이전 달','pay-move','-1')+btn('이번 달','pay-move','0')+btn('다음 달','pay-move','1')+'</div></div>'+
  '<ol class="pay-steps">'+steps.map(([t,ok],i)=>'<li'+(ok?' class="done"':i===next?' class="now" aria-current="step"':'')+'>'+t+'<span class="sr-only">'+(ok?' 마침':' 남음')+'</span></li>').join('')+'</ol>'+
  (!r.rate?'<p class="notice">먼저 아래 "4대보험 요율"을 확인하고 저장하세요.</p>':'')+
  (r.rate&&payLate()&&!done?'<p class="notice">'+r.month.slice(0,4)+'년 요율을 아직 저장하지 않아 '+r.rate.slice(0,4)+'년 요율로 계산합니다. 아래 "4대보험 요율"에서 새 요율을 저장하세요.</p>':'')+
  (r.rate&&!payLate()&&!done&&r.month>='2027-07'&&r.month.slice(5)>='07'&&r.rate<r.month.slice(0,4)+'-07'?'<p class="notice">국민연금 상·하한액은 해마다 7월에 바뀝니다. 공단 안내를 보고 아래 "4대보험 요율"에서 '+r.month.slice(0,4)+'년 7월부터로 새로 저장하세요.</p>':'')+
  (missing.length?'<p class="notice">급여 기준이 없는 직원이 '+missing.length+'명 있습니다: '+missing.map(x=>esc(x.name)).join(', ')+'. 기준이 없으면 초안에서 빠집니다.</p>':'')+
  (changed.length&&!done?'<p class="notice">저장한 뒤 기준이나 요율이 바뀐 직원이 있습니다: '+changed.map(x=>esc(x.name)).join(', ')+'. <strong>다시 계산</strong>을 누르세요.</p>':'')+
  (drift.length?'<p class="notice">'+(done?'확정한 뒤 근태가 바뀐 직원이 있습니다: '+names(drift)+'. 다시 열어 계산하거나, 차이를 다음 달 "이번 달에만 더 주는 돈"에 넣으세요.':'초안을 만든 뒤 근태가 바뀐 직원이 있습니다: '+names(drift)+'. <strong>다시 계산</strong>을 누르세요. 시간을 직접 고친 직원은 "고치기"에서 확인하고 저장해야 합니다.')+'</p>':'')+
  (late.length&&!done?'<p class="notice">지난달을 확정한 뒤 근태가 바뀐 직원이 있습니다: '+names(late)+'. 지난달 명세서와 견주어 차이를 이번 달 "더 주는 돈"에 넣거나, 지난달을 다시 여세요.</p>':'')+
  (unset.length&&!done?'<p class="notice">초과근무를 돈으로 줄지 휴가로 줄지 정하지 않아 <strong>급여에 넣지 않은 직원</strong>이 있습니다: '+unset.map(x=>esc(x.name)+' '+duration(x.suggestion.unset)).join(', ')+'. 근태·초과근무의 "월별 보상 방식 지정"에서 정한 뒤 다시 계산하세요.</p>':'')+
  (waiting.length&&!done?'<p class="muted">이 달 초과근무 보고나 휴가가 아직 결재 중인 직원: '+names(waiting)+'. 결재가 끝나면 다시 계산하세요.</p>':'')+
  (gone.length&&r.rate&&!done?'<details class="sub-details"'+(gone.some(x=>x.paidBefore)?' open':'')+'><summary>퇴직한 직원의 마지막 급여</summary><p class="muted">이 달에 일하고 그만둔 직원만 넣으세요. 넣은 뒤 "고치기"에서 급여를 줄 날수를 고칩니다.</p><div class="actions">'+gone.map(x=>btn(esc(x.name)+' 넣기','pay-include',x.user_id)).join('')+'</div></details>':'')+
  (s.reason&&!done?'<p class="muted">다시 연 까닭: '+esc(s.reason)+'</p>':'')+
  (done?'<p class="ok-note">확정했습니다. '+esc(name(s.actor_id))+' · '+date(s.changed_at)+' · 지급일 '+dayLabel(s.pay_day)+'</p>'+(orgModuleOn('accounting')?'<p class="muted">급여는 장부로 저절로 넘어가지 않습니다. 예산에서 빼려면 인건비 지출 품의와 결의를 따로 올리세요.</p>':''):r.rate&&(ready.length||slips.length||gone.length)?'<form class="workform inline-form" data-action="pay_make"><label>급여 지급일<input type="date" name="payDay" required value="'+esc(s.pay_day||payGuessDay(r.month))+'"></label><button class="'+(slips.length?'':'primary')+'">'+(slips.length?'다시 계산':'초안 만들기')+'</button></form>':'')+
  (slips.length?'<div class="flat-stats pay-total">'+[['지급합계',total('gross')],['공제합계',total('deduct')],['실지급액',total('net')]].map(([k,v])=>'<div><span>'+k+'</span><strong>'+payWon(v)+'원</strong></div>').join('')+'</div>'+
   table(['직원','지급합계','공제합계','실지급액','',''],slips.map(x=>[esc(x.name)+(x.retired?' (퇴직)':'')+(x.slip.changed?'<br><small class="late">다시 계산 필요</small>':x.slip.drift?'<br><small class="late">근태가 바뀜</small>':x.slip.body.low?'<br><small class="late">최저시급보다 낮음</small>':done&&x.retired?'<br><small class="late">인쇄해서 전하세요</small>':done?'<br><small class="muted">'+(x.slip.read_at?dayLabel(sheetIso(x.slip.read_at))+' 확인함':'아직 열지 않음')+'</small>':''),payWon(x.slip.body.gross),payWon(x.slip.body.deduct),'<strong>'+payWon(x.slip.body.net)+'</strong>',btn('명세서','pay-slip',x.user_id),done?'':btn('고치기','pay-edit',x.user_id)]))+
   '<div data-pay-editor>'+(editing?payEditor(editing):'')+'</div>'+
   '<div class="actions">'+btn('급여대장 보기','pay-book','1')+btn('엑셀 저장','pay-xlsx','1')+(done?'':btn('이 달 급여 확정','pay-confirm','1','primary'))+'</div>'+
   (done?data.role==='admin'?'<details class="sub-details"><summary>잘못 확정했나요?</summary><form class="workform inline-form" data-action="pay_reopen"><label>다시 여는 까닭<input name="reason" maxlength="300" required></label><button>다시 열기</button></form><p class="muted">다시 열면 다시 확정할 때까지 직원에게 이 달 명세서가 보이지 않습니다.</p></details>':'<p class="muted">고치려면 기관 관리자가 다시 열어야 합니다.</p>':'<p class="muted">확정하면 직원마다 자기 명세서를 볼 수 있고 홈에 알림이 뜹니다. 퇴직한 직원은 로그인할 수 없으니 명세서를 인쇄해 전하세요. 돈을 보내지는 않습니다.</p>'):'<p class="empty">아직 만든 급여가 없습니다.</p>')+'</section>'+
  boxDetails('직원별 급여 기준',payPeople())+boxDetails('4대보험 요율',payRates())+
  boxDetails('계산 방법','<ul><li>통상시급은 기본급과 통상임금에 넣는 수당을 월 기준시간으로 나눕니다. 연장과 휴일은 1.5배, 휴일 8시간을 넘으면 2배, 밤 10시부터 아침 6시까지는 0.5배를 더합니다. 직원 5명 미만이면 가산하지 않게 바꿀 수 있습니다.</li><li>승인된 초과근무 결과보고 가운데 보상 방식을 "수당"으로 정한 것만 넣습니다. 토요일 근무는 연장으로 봅니다. 취업규칙에 휴일로 정했으면 휴일 시간으로 옮기세요.</li><li>국민연금은 신고한 기준소득월액, 건강보험은 보수월액으로 계산합니다. 적지 않으면 이번 달 과세 급여를 씁니다. 공단 고지 금액과 다르면 고지 금액을 넣으세요.</li><li>소득세는 국세청 간이세액표를 보고 직접 넣습니다. 지방소득세는 소득세의 10%입니다.</li><li>연말정산, 퇴직금, 두루누리 지원금, 4대보험 신고, 급여 이체는 하지 않습니다.</li><li>처음 쓰는 달은 지금 쓰던 급여대장과 나란히 놓고 한 사람씩 견주어 보세요. 근로계약과 취업규칙에 따라 다를 수 있으니 노무사 확인을 권합니다.</li></ul>');
}
const sheetIso=x=>new Date(Date.parse(x)+324e5).toISOString().slice(0,10);
const payGuessDay=m=>{const last=(data.payroll.mine[0]?.pay_day||'').slice(8);return m+'-'+(last&&last<='28'?last:'25')};

// ---- 한 사람 고치기 ----
const payPairs=(prefix,list,flags=[],labels=['이름','금액 (원)'])=>'<div data-pay-pairs="'+prefix+'">'+[...list,{}].map((x,i)=>payPair(prefix,x,i,flags,labels)).join('')+'</div><button type="button" data-pay-row="'+prefix+'">한 줄 더 넣기</button>';
const payPair=(prefix,x,i,flags,labels)=>'<div class="pay-pair"><label>'+labels[0]+'<input name="'+prefix+'Name'+i+'" maxlength="30" value="'+esc(x.name||'')+'"></label><label>'+labels[1]+'<input name="'+prefix+'Amount'+i+'" type="number" inputmode="numeric" step="1" value="'+esc(x.amount??'')+'"></label>'+flags.map(([k,t])=>'<label class="check"><input type="checkbox" name="'+prefix+k+i+'"'+(x[k]?' checked':'')+'>'+t+'</label>').join('')+'</div>';
const payList=(b,prefix,flags=[])=>{const out=[];for(let i=0;prefix+'Name'+i in b;i++){const name=b[prefix+'Name'+i].trim();if(prefix==='item'&&name==='식대'&&b[prefix+'Amount'+i]==='')continue;if(name||b[prefix+'Amount'+i]!=='')out.push({name,amount:b[prefix+'Amount'+i]===''?NaN:Number(b[prefix+'Amount'+i]),...Object.fromEntries(flags.map(k=>[k,!!b[prefix+k+i]]))})}return out};
const payListBad=list=>list.find(x=>!x.name||!Number.isInteger(x.amount));
const payClock=x=>JSON.stringify([x.part.days,x.work,x.rest,x.extra,x.night,x.holiday,x.holidayOver,x.unpaid]);
const payFixed=[['pension','국민연금'],['health','건강보험'],['care','장기요양보험'],['employment','고용보험'],['tax','소득세'],['localTax','지방소득세']];
const payFlags={item:[['ordinary','통상임금에 넣음'],['taxfree','비과세']],add:[['taxfree','비과세']]};
function payEditor(x){
 const i=payFill?.id===x.user_id?payFill.input:x.slip.input,p=payProfileOf(x.user_id)?.body,hour=(label,k)=>payNumber(label,k,payHour(i[k]),'min="0" max="744" step="any" required'),notes=x.suggestion?.notes||[];
 return '<form class="workform pay-edit" data-action="pay_slip_save" data-user="'+esc(x.user_id)+'" data-version="'+x.slip.version+'" data-of="'+i.part.of+'"><h3 tabindex="-1">'+esc(x.name)+' '+payTitle(payData.month)+' 급여 고치기</h3>'+
  (x.slip.drift?'<p class="notice">마지막으로 저장한 뒤 근태가 바뀌었습니다. "근태에서 다시 채우기"를 누르거나, 아래 시간을 직접 고친 뒤 저장하세요.</p>'+orgCheck('keepTimes','근태를 확인했고 지금 적힌 시간이 맞습니다',false):'')+
  (notes.length?'<div class="notice"><strong>근태에서 읽은 것</strong><ul>'+notes.map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul></div>':'')+
  '<fieldset><legend>시간 (소수로 적어도 됩니다)</legend><div class="form-grid">'+(p?.kind==='hour'?hour('일한 시간','work')+hour('주휴 시간','rest'):'')+hour('연장','extra')+hour('야간 (밤 10시~아침 6시)','night')+hour('휴일 (하루 8시간까지)','holiday')+hour('휴일 (하루 8시간 넘은 시간)','holidayOver')+hour('무급휴가','unpaid')+'</div>'+
  btn('근태에서 다시 채우기','pay-fill',x.user_id).replace('<button','<button type="button"')+'</fieldset>'+
  '<fieldset><legend>날수로 나누기</legend><div class="form-grid">'+payNumber('이 달 '+i.part.of+'일 가운데 급여를 줄 날수','days',i.part.days,'min="0" max="'+i.part.of+'" step="1" required')+'</div><p class="muted">달 중간에 들어오거나 그만둔 직원만 고칩니다.</p></fieldset>'+
  '<fieldset><legend>이번 달에만 더 주는 돈</legend><p class="muted">명절수당이나 지난달 덜 준 돈입니다. 빼려면 금액 앞에 -를 붙이세요.</p>'+payPairs('add',i.adds,payFlags.add)+'</fieldset>'+
  '<fieldset><legend>이번 달에만 빼는 돈</legend><p class="muted">연말정산이나 보험료 정산입니다. 돌려주는 돈은 금액 앞에 -를 붙이세요.</p>'+payPairs('cut',i.cuts)+'</fieldset>'+
  '<fieldset><legend>보험료와 세금 직접 넣기</legend><p class="muted">비워 두면 계산한 금액을 씁니다. 공단 고지서와 다르면 고지 금액을 적으세요.</p><div class="form-grid">'+payFixed.map(([k,t])=>payNumber(t,'fixed_'+k,i.fixed[k],'min="0" step="1" placeholder="계산한 금액"')).join('')+'</div></fieldset>'+
  '<div class="actions"><button class="primary">저장하고 계산</button><button type="button" data-pay-close>닫기</button><button type="button" data-pay-remove="'+esc(x.user_id)+'">이 달 급여에서 빼기</button></div></form>';
}
// ---- 직원별 기준 ----
function payPeople(){
 const r=payData,people=r.people.filter(x=>!x.retired||payProfilesOf(x.user_id).length),x=people.find(y=>y.user_id===payPerson);
 return '<p>직원마다 한 번 넣어 두면 달마다 이어서 씁니다. 급여가 바뀌면 바뀐 달로 새로 저장하세요. 지난 달 금액은 그대로 남습니다.</p>'+
  table(['직원','급여','시작한 달',''],people.map(y=>{const p=payProfileOf(y.user_id)||payProfilesOf(y.user_id).at(-1);return [esc(y.name)+(y.retired?' (퇴직)':''),p?(p.body.kind==='hour'?'시급 ':'월 ')+payWon(p.body.base+(p.body.kind==='hour'?0:p.body.items.reduce((n,z)=>n+z.amount,0)))+'원':'<span class="late">아직 없음</span>',p?payTitle(p.from_month):'',btn(p?'고치기':'넣기','pay-person',y.user_id)]}))+
  '<div data-pay-profile>'+(x?payProfileForm(x):'')+'</div>';
}
// 하루 8시간, 주 40시간이면 (40+8)×52.14÷12 = 209시간이다.
function payHours(id){
 const s=orgSettingsNow(),own=s.memberHours.find(x=>x.userId===id);if(!own||s.shiftWorkers.includes(id))return 209;
 const week=Math.min(2400,own.days.length*Math.min(480,shiftMinutes(own)))/60;return week>=40?209:Math.ceil((week+(week>=15?week/5:0))*365/7/12);
}
function payProfileForm(x){
 const list=payProfilesOf(x.user_id),at=payProfileOf(x.user_id)||list.at(-1),p=at?.body||{kind:'month',base:'',hours:payHours(x.user_id),items:[{name:'식대',amount:'',ordinary:true,taxfree:true}],pension:true,health:true,employment:true,pensionBase:null,healthBase:null,tax:0,cuts:[]};
 return '<form class="workform pay-edit" data-action="pay_profile_save" data-user="'+esc(x.user_id)+'"><h3 tabindex="-1">'+esc(x.name)+' 급여 기준</h3>'+
  (list.length?'<p class="muted">저장된 기준: '+list.map(y=>payTitle(y.from_month)+'부터 <button type="button" data-pay-profile-delete="'+esc(y.from_month)+'" aria-label="'+payTitle(y.from_month)+' 기준 지우기">지우기</button>').join(' · ')+'</p>':'')+
  '<div class="form-grid"><label>이 달부터 적용<input type="month" name="fromMonth" required min="2026-01" value="'+esc(at&&at.from_month>payData.month?at.from_month:payData.month)+'"></label><label>급여 형태<select name="kind"><option value="month"'+(p.kind==='month'?' selected':'')+'>월급</option><option value="hour"'+(p.kind==='hour'?' selected':'')+'>시급</option></select></label>'+
  payNumber('기본급 또는 시급 (원)','base',p.base,'min="1" step="1" required')+payNumber('월 통상임금 기준시간','hours',p.hours,'min="1" max="300" step="0.01" required')+'</div><p class="muted">주 40시간이면 209시간입니다. 주휴시간까지 더한 시간입니다.</p>'+
  '<fieldset><legend>달마다 주는 수당</legend><p class="muted">정기적으로 모두에게 주기로 한 수당은 통상임금에 넣습니다. 식대는 보통 월 20만 원까지 비과세입니다.</p>'+payPairs('item',p.items,payFlags.item)+'</fieldset>'+
  '<fieldset><legend>4대보험</legend><p class="muted">나이, 근무시간, 계약 기간에 따라 가입하지 않는 직원은 끄세요. 예를 들어 60세가 넘으면 국민연금을 내지 않습니다.</p>'+[['pension','국민연금',p.pension],['health','건강보험·장기요양보험',p.health],['employment','고용보험',p.employment]].map(([k,t,on])=>orgCheck(k,t,on)).join('')+'<div class="form-grid">'+payNumber('국민연금 기준소득월액 (선택)','pensionBase',p.pensionBase,'min="0" step="1" placeholder="비우면 이번 달 과세 급여"')+payNumber('건강보험 보수월액 (선택)','healthBase',p.healthBase,'min="0" step="1" placeholder="비우면 이번 달 과세 급여"')+'</div></fieldset>'+
  '<fieldset><legend>세금과 그 밖의 공제</legend><div class="form-grid">'+payNumber('월 소득세 (간이세액표)','tax',p.tax,'min="0" step="1" required')+'</div><p class="muted">국세청 홈택스의 근로소득 간이세액표에서 급여와 부양가족 수로 찾아 넣으세요. 지방소득세는 저절로 계산합니다.</p>'+payPairs('cut',p.cuts)+'<p class="muted">상조회비처럼 달마다 빼기로 한 돈입니다.</p></fieldset>'+
  '<div class="actions"><button class="primary">급여 기준 저장</button><button type="button" data-pay-close>닫기</button></div></form>';
}
// ---- 요율 ----
// 해가 바뀌었는데 지난해 요율을 쓰고 있다.
const payLate=()=>!!payData.rate&&payData.rate.slice(0,4)<payData.month.slice(0,4);
const payPercent=[['pension','국민연금'],['health','건강보험'],['care','장기요양보험, 보수 기준'],['employment','고용보험 (실업급여)'],['stable','고용안정·직업능력개발 (기관만)'],['accident','산재보험 (기관만)']];
function payRates(){
 const saved=payRateOf(),later=payLate(),next=payData.suggested,v=later?{...saved.body,pension:next.pension,minWage:next.minWage,...(next.known?{health:next.health,care:next.care}:{})}:saved?.body||payData.suggested;
 return '<p>직원과 기관이 내는 것을 더한 요율입니다. 직원 몫은 절반입니다. 요율이 바뀌면 바뀐 달로 새로 저장하세요.</p>'+
  (saved?'<p class="muted">'+payTitle(saved.from_month)+'부터 쓰는 요율입니다.'+(payData.rates.length>1?' 저장된 달: '+payData.rates.map(x=>payTitle(x.from_month)).join(', '):'')+'</p>':'<p class="notice">2026년 12월에 확인한 법령으로 채웠습니다. 국민연금 상·하한액은 해마다 7월에 바뀌고, 산재보험 요율은 기관마다 달라 비워 두었습니다. 공단 고지서와 맞춰 보고 저장하세요.</p>')+
  (later?'<p class="notice">'+payData.month.slice(0,4)+'년 요율을 아직 저장하지 않았습니다. '+(next.known?'국민연금 '+next.pension/1e4+'%, 건강보험 '+next.health/1e4+'%, 장기요양 '+next.care/1e4+'%, 최저시급 '+next.minWage.toLocaleString('ko-KR')+'원은 고시된 값으로 채웠습니다. 고용보험은 올린다는 정부 발표가 있었으니 공단 안내를 확인하세요. 산재보험도 새 통지서를 보고 고친 뒤 ':'국민연금은 법에 따라 '+next.pension/1e4+'%라 그렇게 채웠습니다. 나머지 요율과 최저시급은 공단과 고용노동부 안내를 보고 고쳐 ')+payData.month.slice(0,4)+'년 1월부터로 저장하세요.</p>':'')+
  '<form class="workform" data-action="pay_rates_save"><div class="form-grid"><label>이 달부터 적용<input type="month" name="fromMonth" required min="2026-01" value="'+esc(later?payData.month.slice(0,4)+'-01':saved?.from_month||payData.month.slice(0,4)+'-01')+'"></label>'+payPercent.map(([k,t])=>payNumber(t+' (%)',k,+(v[k]/1e4).toFixed(4),'min="0" max="40" step="0.0001" required')).join('')+
  payNumber('국민연금 기준소득월액 하한 (원)','pensionMin',v.pensionMin,'min="0" step="1" required')+payNumber('국민연금 기준소득월액 상한 (원)','pensionMax',v.pensionMax,'min="0" step="1" required')+payNumber('최저시급 (원, 모르면 비움)','minWage',v.minWage||'','min="0" step="1"')+'</div>'+
  orgCheck('premium','연장·야간·휴일에 더 줍니다 (직원 5명 이상)',v.premium,'직원이 늘 5명 미만인 기관은 근로기준법의 가산 규정이 적용되지 않습니다. 더 주기로 약속했으면 켜 두세요.')+
  '<div class="actions"><button class="primary">요율 저장</button>'+(saved?btn(payTitle(saved.from_month)+' 요율 지우기','pay-rates-delete',saved.from_month).replace('<button','<button type="button"'):'')+'</div></form>';
}

// ---- 명세서와 대장 ----
const payLines=(rows,total)=>ledgerTable([['항목'],['계산'],['금액',1]],[...rows.map(x=>[[esc(x.name)+(x.taxfree?'<small>비과세</small>':''),esc(x.how),payWon(x.amount)]]),[[total[0],'',payWon(total[1])],'sum']]);
// 근로기준법 시행령 제27조의2의 기재사항을 따른다.
function paySheet(month,day,id,b){
 const t=b.times,h=n=>duration(n).replace(' 0분','');
 return '<article class="doc-print-sheet book-sheet pay-sheet"><div class="book-head">'+sheetOrg()+'<h3>임금명세서</h3><p>'+payTitle(month)+'분 · 단위: 원</p></div>'+
  kv([['이름',sheetWho(id)],['소속',sheetDept(id)],['지급일',day],['통상시급',payWon(b.hourly)+'원']])+
  '<h4>지급</h4>'+payLines(b.pay,['지급합계',b.gross])+'<h4>공제</h4>'+payLines(b.cuts,['공제합계',b.deduct])+
  '<div class="ds-figures">'+[['지급합계',b.gross],['공제합계',b.deduct],['실지급액',b.net]].map(([k,v])=>'<div><small>'+k+'</small><strong>'+payWon(v)+'</strong></div>').join('')+'</div>'+
  (t.work||t.extra||t.night||t.holiday?kv([t.work&&['일한 시간',h(t.work)],t.extra&&['연장근로',h(t.extra)],t.night&&['야간근로',h(t.night)],t.holiday&&['휴일근로',h(t.holiday)]].filter(Boolean)):'')+'<p class="ds-fine">금액이나 시간이 맞지 않으면 급여 담당자에게 알려 주세요.</p></article>';
}
function payDialog(label,html){
 const dialog=document.createElement('dialog');dialog.className='document-preview'+(label==='급여대장'?' pay-wide':'');dialog.setAttribute('aria-label',label);
 dialog.innerHTML='<div class="row no-print"><h3>'+label+'</h3><div class="actions"><button type="button" data-pay-print>인쇄 / PDF</button><button type="button" data-pay-shut>닫기</button></div></div>'+html;
 document.body.appendChild(dialog);dialog.addEventListener('click',e=>{const d=e.target.closest('button')?.dataset;if(!d)return;if('payPrint'in d)printDawithDocument();else dialog.close()});
 dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();return dialog;
}
async function payOpenMine(month){
 try{const r=await api({action:'pay_mine',month}),row=data.payroll.mine.find(x=>x.month===month),fresh=row&&!row.read_at;if(row)row.read_at||=new Date().toISOString();
  payDialog('급여명세서',paySheet(month,r.pay_day,r.userId,r.body)).addEventListener('close',()=>{if(fresh&&(tab==='home'||tab==='payroll'&&!data.payroll.manager))render()})}catch(e){say(e.message)}
}
// 급여대장: 직원마다 한 줄, 항목마다 한 칸.
function payTableOf(){
 const list=payData.people.filter(x=>x.slip),names=k=>[...new Set(list.flatMap(x=>x.slip.body[k].map(y=>y.name)))],pay=names('pay'),cuts=names('cuts'),employer=names('employer'),of=(x,k,n)=>x.slip.body[k].filter(y=>y.name===n).reduce((s,y)=>s+y.amount,0);
 const heads=['직원',...pay,'지급합계',...cuts,'공제합계','실지급액'],rows=list.map(x=>[x.name,...pay.map(n=>of(x,'pay',n)),x.slip.body.gross,...cuts.map(n=>of(x,'cuts',n)),x.slip.body.deduct,x.slip.body.net]);
 const eh=['직원',...employer,'합계'],er=list.map(x=>[x.name,...employer.map(n=>of(x,'employer',n)),x.slip.body.employer.reduce((s,y)=>s+y.amount,0)]),sum=rs=>rs.length?['합계',...rs[0].slice(1).map((_,i)=>rs.reduce((s,y)=>s+y[i+1],0))]:[];
 return [[heads,rows,sum(rows)],[eh,er,sum(er)]];
}
function payBook(){
 const draw=([heads,rows,sum])=>ledgerTable(heads.map((h,i)=>[esc(h),i?1:0]),[...rows.map(r=>[r.map((x,i)=>i?payWon(x):esc(x))]),[sum.map((x,i)=>i?payWon(x):x),'sum']]),[main1,emp]=payTableOf(),done=payData.state.status==='confirmed';
 // 항목이 많으면 A4 세로에 다 들어가지 않는다. 지급과 공제로 나눠 그린다.
 const [heads,rows,sum]=main1,mid=heads.indexOf('지급합계')+1,part=(from,to)=>draw([['직원',...heads.slice(from,to)],rows.map(r=>[r[0],...r.slice(from,to)]),[sum[0],...sum.slice(from,to)]]);
 payDialog('급여대장','<article class="doc-print-sheet book-sheet"><div class="book-head">'+sheetOrg()+'<h3>급여대장</h3><p>'+payTitle(payData.month)+'분 · 지급일 '+esc(payData.state.pay_day)+' · 단위: 원'+(done?'':' · 확정 전')+'</p></div><h4>지급</h4>'+part(1,mid)+'<h4>공제와 실지급액</h4>'+part(mid,heads.length)+'<h4>기관이 내는 보험료</h4>'+draw(emp)+'<p class="ds-fine">기관이 내는 보험료는 직원 급여에서 빼지 않습니다. 공단 고지서와 맞춰 보세요.</p></article>');
}
async function payExcel(){
 const [a,b]=payTableOf(),sheet=(name,[heads,rows,sum])=>({name,rows:[heads,...rows,sum],widths:heads.map((_,i)=>i?14:12)});
 const slips=payData.people.filter(x=>x.slip).flatMap(x=>[...x.slip.body.pay.map(y=>[x.name,'지급',y.name,y.how,y.amount]),...x.slip.body.cuts.map(y=>[x.name,'공제',y.name,y.how,y.amount])]);
 try{saveFile('급여대장_'+payData.month+'.xlsx',await XlsxLite.write([sheet('급여대장',a),sheet('기관 부담 보험료',b),{name:'계산 내역',rows:[['직원','구분','항목','계산','금액'],...slips],widths:[12,8,22,44,14]}]),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}catch(e){say(e.message)}
}

// ---- 보내기 ----
async function payWork(body,message){
 if(busy)return false;busy=true;say('처리 중입니다.');
 try{await api(body);payEdit=payPerson='';payFill=null;payDirty=false;say(message);return true}catch(e){say(e.message);return false}finally{busy=false}
}
// 저장한 뒤 열어 둔 상자를 다시 연다.
async function payAfter(){
 const open=[...main.querySelectorAll('[data-payroll] details[open]>summary')].map(x=>x.textContent),y=window.scrollY;await payLoad();
 for(const s of main.querySelectorAll('[data-payroll] details>summary'))if(open.includes(s.textContent))s.parentElement.open=true;window.scrollTo(0,y);
}
function paySubmit(b,f){
 if(!String(b.action).startsWith('pay_'))return false;
 if(!f.matches('.pay-edit')&&!payLeave())return true;
 const num=(k,empty=null)=>b[k]===''||b[k]===undefined?empty:Number(b[k]),version=payData.state.version,month=payData.month;let body,message='저장했습니다.';
 if(b.action==='pay_make'){body={action:b.action,month,payDay:b.payDay,version};message='계산했습니다. 직원마다 금액을 확인하세요.'}
 else if(b.action==='pay_reopen'){if(!confirm('다시 열면 직원에게 이 달 명세서가 보이지 않습니다. 열까요?'))return true;body={action:b.action,month,version,reason:b.reason};message='다시 열었습니다.'}
 else if(b.action==='pay_rates_save')body={action:b.action,fromMonth:b.fromMonth,version:payData.rates.find(x=>x.from_month===b.fromMonth)?.version||0,rates:{...Object.fromEntries(payPercent.map(([k])=>[k,Math.round(num(k)*1e4)])),pensionMin:num('pensionMin'),pensionMax:num('pensionMax'),minWage:num('minWage',0),premium:!!b.premium}};
 else if(b.action==='pay_profile_save'){
  const items=payList(b,'item',['ordinary','taxfree']),cuts=payList(b,'cut'),bad=payListBad([...items,...cuts]);if(bad){say('"'+(bad.name||'이름 없는 줄')+'"의 이름과 금액을 모두 넣거나 둘 다 비우세요.');return true}
  body={action:b.action,userId:f.dataset.user,fromMonth:b.fromMonth,version:payProfilesOf(f.dataset.user).find(x=>x.from_month===b.fromMonth)?.version||0,profile:{kind:b.kind,base:num('base'),hours:num('hours'),items,pension:!!b.pension,pensionBase:num('pensionBase'),health:!!b.health,healthBase:num('healthBase'),employment:!!b.employment,tax:num('tax',0),cuts}};
 }else{
  const adds=payList(b,'add',['taxfree']),cuts=payList(b,'cut'),bad=payListBad([...adds,...cuts]),one=payData.people.find(x=>x.user_id===f.dataset.user),old=one.slip.input;if(bad){say('"'+(bad.name||'이름 없는 줄')+'"의 이름과 금액을 모두 넣거나 둘 다 비우세요.');return true}
  body={action:b.action,month,userId:f.dataset.user,version:Number(f.dataset.version),seen:one.suggestion?.seen||'',keepTimes:!!b.keepTimes,input:{newcomer:!!(payFill?.id===one.user_id?payFill.input:old).newcomer,part:{days:num('days')},...Object.fromEntries(['work','rest','extra','night','holiday','holidayOver','unpaid'].map(k=>[k,k in b?payMin(b[k]):old[k]])),adds,cuts,fixed:Object.fromEntries(payFixed.map(([k])=>[k,num('fixed_'+k)]))}};
  message='저장하고 다시 계산했습니다.';
 }
 void payWork(body,message).then(ok=>ok&&payAfter());return true;
}
const payShow=(selector,html)=>{const box=main.querySelector(selector);box.innerHTML=html;payDirty=false;box.querySelector('h3')?.focus({preventScroll:true});box.scrollIntoView({block:'start'})};
document.addEventListener('input',e=>{if(e.target.closest?.('.pay-edit'))payDirty=true});
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
 if(d.payMine){void payOpenMine(d.payMine);return}
 if(!main.querySelector('[data-payroll]'))return;
 if(d.payMove){if(!payLeave())return;payMonth=d.payMove==='0'?koreaToday().slice(0,7):payMove(payMonth,Number(d.payMove));payEdit=payPerson='';payFill=null;await payLoad();main.querySelector('[data-pay-move="'+d.payMove+'"]')?.focus()}
 else if(d.payEdit||d.payPerson){
  if(!payLeave())return;const x=payData.people.find(y=>y.user_id===(d.payEdit||d.payPerson));payFill=null;
  if(d.payEdit&&!payProfileOf(x.user_id)){say('이 직원의 급여 기준이 없습니다. 아래에서 먼저 넣으세요.');return}
  main.querySelector('[data-pay-editor]')?.replaceChildren();main.querySelector('[data-pay-profile]').replaceChildren();
  if(d.payEdit){payEdit=x.user_id;payShow('[data-pay-editor]',payEditor(x))}else{payPerson=x.user_id;payShow('[data-pay-profile]',payProfileForm(x))}
 }
 else if(d.payFill){const x=payData.people.find(y=>y.user_id===d.payFill),old=x.slip.input;if(!x.suggestion){say('근태에서 읽을 값이 없습니다.');return}
  // 사람이 넣은 수당과 공제는 지키고 시간과 날수만 바꾼다.
  if(payClock(old)!==old.seen&&!confirm('직접 고친 시간과 날수가 근태에서 읽은 값으로 바뀝니다. 바꿀까요?'))return;
  payFill={id:x.user_id,input:{...x.suggestion.input,adds:old.adds,cuts:old.cuts,fixed:x.suggestion.input.newcomer===old.newcomer?old.fixed:{...old.fixed,pension:x.suggestion.input.fixed.pension,health:x.suggestion.input.fixed.health,care:x.suggestion.input.fixed.care}}};payShow('[data-pay-editor]',payEditor(x));payDirty=true;say('근태 기록으로 시간을 채웠습니다. 확인하고 저장하세요.')}
 else if('payClose'in d){if(!payLeave())return;payEdit=payPerson='';payFill=null;payDirty=false;b.closest('form').remove()}
 else if(d.payRow){const box=b.previousElementSibling,i=box.children.length;if(i>=15){say('15줄까지 넣을 수 있습니다.');return}box.insertAdjacentHTML('beforeend',payPair(d.payRow,{},i,payFlags[d.payRow]||[],['이름','금액 (원)']));box.lastElementChild.querySelector('input').focus()}
 else if(d.payInclude){if(!payLeave())return;const day=main.querySelector('form[data-action=pay_make] [name=payDay]')?.value||payGuessDay(payData.month);if(await payWork({action:'pay_make',month:payData.month,payDay:day,version:payData.state.version,include:[d.payInclude]},'넣었습니다. "고치기"에서 급여를 줄 날수를 확인하세요.'))await payAfter()}
 else if(d.payRemove){const x=payData.people.find(y=>y.user_id===d.payRemove);if(confirm(x.name+'님을 이 달 급여에서 뺄까요? "다시 계산"을 누르면 다시 들어옵니다.')&&await payWork({action:'pay_slip_delete',month:payData.month,userId:x.user_id,version:x.slip.version},'뺐습니다.'))await payAfter()}
 else if(d.payProfileDelete){const id=b.closest('form').dataset.user,x=payProfilesOf(id).find(y=>y.from_month===d.payProfileDelete);if(confirm(payTitle(x.from_month)+'부터 적용한 기준을 지울까요?')&&await payWork({action:'pay_profile_delete',userId:id,fromMonth:x.from_month,version:x.version},'지웠습니다.'))await payAfter()}
 else if(d.payRatesDelete){const x=payData.rates.find(y=>y.from_month===d.payRatesDelete);if(confirm(payTitle(x.from_month)+'부터 적용한 요율을 지울까요?')&&await payWork({action:'pay_rates_delete',fromMonth:x.from_month,version:x.version},'지웠습니다.'))await payAfter()}
 else if(d.paySlip){const x=payData.people.find(y=>y.user_id===d.paySlip);payDialog('급여명세서'+(payData.state.status==='confirmed'?'':' (확정 전)'),paySheet(payData.month,payData.state.pay_day,x.user_id,x.slip.body))}
 else if(d.payBook)payBook();
 else if(d.payXlsx)void payExcel();
 else if(d.payConfirm){if(!payLeave())return;const n=payData.people.filter(x=>x.slip).length,unset=payData.people.filter(x=>x.slip&&x.suggestion?.unset).length;if(confirm((unset?'보상 방식을 정하지 않은 초과근무가 있는 직원이 '+unset+'명 있고, 그 시간은 급여에 없습니다.\n\n':'')+payTitle(payData.month)+' 급여를 직원 '+n+'명 금액으로 확정할까요? 확정하면 직원이 자기 명세서를 볼 수 있습니다.')&&await payWork({action:'pay_confirm',month:payData.month,version:payData.state.version},'확정했습니다. 직원 홈에 명세서 알림이 뜹니다.')){await load()}}
});
