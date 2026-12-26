// An authoritative, read-only month snapshot. The export uses the exact same
// returned rows, rather than recomputing from limited dashboard history.
const hrSummarySnapshots=new WeakMap();
const hrSummaryModes={pay:'수당',time_off:'보상휴가',review:'개별 검토'};
const hrSummaryFields=[
  ['recorded_days','출퇴근 기록 일수'],['complete_days','완료 일수'],['open_days','미퇴근 일수'],['invalid_days','오류 일수'],
  ['elapsed_minutes','체류 시간(분)'],['leave_approved_minutes','승인 휴가(분)'],['other_leave_minutes','승인 휴가 중 연차 외(분)'],['leave_pending_minutes','결재 대기 휴가(분)'],
  ['leave_pending_count','결재 대기 휴가(건)'],['leave_cancel_pending_count','결재 대기 휴가 취소(건)'],['overtime_approved_count','승인 초과근무 신청(건)'],
  ['overtime_approved_minutes','승인 초과근무 신청(분)'],['overtime_pending_count','대기 초과근무 신청(건)'],
  ['overtime_pending_minutes','대기 초과근무 신청(분)'],['report_approved_count','승인 초과근무 결과(건)'],
  ['report_approved_minutes','승인 초과근무 결과(분)'],['report_pending_count','대기 초과근무 결과(건)'],
  ['report_pending_minutes','대기 초과근무 결과(분)'],['awaiting_report_count','결과보고 미제출(건)'],
  ['correction_pending_count','결재 대기 정정(건)'],['correction_applied_count','반영 완료 정정(건)'],
  ['correction_unapplied_count','승인 후 미반영 정정(건)'],['correction_conflict_count','미반영 중 충돌(건)']
];
const hrSummaryFlag=r=>r.review_required?'확인 필요':r.recorded_days||r.leave_approved_minutes||r.report_approved_count||r.correction_applied_count?'현재 확인 항목 없음':'자료 없음';
function hrSummaryCsv(snapshot){
  const rows=[['조회 월','조회 시각(UTC)','직원','현재 부서',...hrSummaryFields.map(x=>x[1]),'보상 방식','점검 상태'],
    ...snapshot.rows.map(r=>[snapshot.month,snapshot.generated_at,r.name,r.department||'미배정',...hrSummaryFields.map(x=>r[x[0]]),
      hrSummaryModes[r.mode]||'미지정',hrSummaryFlag(r)])];
  const safe=value=>{
    let s=String(value??'');
    // Prevent spreadsheet formula injection, including leading spaces or tabs.
    if(typeof value==='string'&&(/^[\s\uFEFF]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s)))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  };
  return '\ufeff'+rows.map(r=>r.map(safe).join(',')).join('\r\n');
}
function hrSummaryUI(admin) {
  return '<section class="panel" data-hrsummary-panel><div class="row"><h2>'+esc(hrMonth)+' '+(admin?'기관':'내')+' 월말 근태 점검</h2>'+
    '<button type="button" data-hrsummary-query>월 집계 조회</button></div>'+
    '<p class="muted">현재 조회 월의 전체 원본 기록을 다시 조회해 직원별 출퇴근, 휴가, 초과근무, 정정 대기 상태를 함께 점검합니다.</p>'+
    '<div data-hrsummary-result aria-live="polite"><p class="muted">월 집계 조회 후 CSV를 내려받을 수 있습니다. 내려받은 인사 자료는 접근 권한과 보존 기준에 따라 안전하게 관리해 주세요.</p></div></section>';
}
function hrSummaryResult(snapshot){
  const closure=snapshot.closure||{status:'open',version:0};
  const locked=closure.status==='closed';
  const current=new Date(Date.now()+32400000).toISOString().slice(0,7);
  const controls=data.role==='admin'&&snapshot.month<current?'<div class="row"><label>마감·재개 사유<input maxlength="500" data-hrclose-reason required placeholder="처리 사유를 적어 주세요"></label><button type="button" data-hrclose="'+(locked?'hr_month_reopen':'hr_month_close')+'" '+(!locked&&snapshot.rows.some(r=>r.review_required)?'disabled':'')+'>'+ (locked?'마감 재개':'월 마감 확정')+'</button></div>':'';
  const closeStatus='<div class="notice"><strong>'+(locked?'마감 완료':'마감 전')+'</strong>'+(closure.changed_at?' · '+esc(date(closure.changed_at)):'')+(closure.reason?' · '+esc(closure.reason):'')+'<p>지난 달만 마감할 수 있습니다. 미처리 근태·결재·결과보고가 없어야 합니다. 확정 후 기록 변경은 재개해야 가능합니다. 급여 확정은 별도입니다.</p>'+controls+'</div>';
  const lines=snapshot.rows.map(r=>[
    esc(r.name)+'<br><small class="muted">'+esc(r.department||'미배정')+'</small>',
    '기록 '+fmt(r.recorded_days)+'일<br>완료 '+fmt(r.complete_days)+' · 미퇴근 '+fmt(r.open_days)+' · 오류 '+fmt(r.invalid_days),
    duration(r.elapsed_minutes),
    '승인 '+duration(r.leave_approved_minutes)+(r.other_leave_minutes?'<br>그중 연차 외 '+duration(r.other_leave_minutes):'')+(r.leave_cancel_pending_count?'<br>취소 결재 중 '+fmt(r.leave_cancel_pending_count)+'건':'')+'<br>대기 '+duration(r.leave_pending_minutes)+' ('+fmt(r.leave_pending_count)+'건)',
    '승인 신청 '+fmt(r.overtime_approved_count)+'건 · '+duration(r.overtime_approved_minutes)+'<br>대기 신청 '+fmt(r.overtime_pending_count)+'건 · '+duration(r.overtime_pending_minutes)+
      '<br>승인 결과 '+fmt(r.report_approved_count)+'건 · '+duration(r.report_approved_minutes)+'<br>대기 결과 '+fmt(r.report_pending_count)+'건 · '+duration(r.report_pending_minutes),
    fmt(r.awaiting_report_count)+'건',
    '결재 대기 '+fmt(r.correction_pending_count)+'건<br>반영 완료 '+fmt(r.correction_applied_count)+'건<br>승인 후 미반영 '+fmt(r.correction_unapplied_count)+'건'+
      (r.correction_conflict_count?'<br>원본 변경·시간 겹침 '+fmt(r.correction_conflict_count)+'건':''),
    esc(hrSummaryModes[r.mode]||'미지정'),esc(hrSummaryFlag(r))
  ]);
  return closeStatus+'<div class="row"><p class="muted">조회 기준 '+esc(date(snapshot.generated_at))+' · '+fmt(snapshot.rows.length)+'명</p>'+
    '<button type="button" data-hrsummary-export>월 집계 CSV 저장</button></div>'+
    table(['직원','출퇴근 기록','체류 합계','휴가','초과근무 신청·결과','미보고','정정','보상 방식','점검'],lines)+
    '<p class="muted">시작일 기준으로 합산하며, 승인된 초과근무 결과만 실제 시간으로 집계합니다. 미보고에는 미래 근무의 승인된 신청도 포함될 수 있습니다. 정정은 승인 후 실제 반영된 기록만 체류 시간에 포함됩니다. 미기록 일수나 체류 시간만으로 결근·근로시간·수당을 판정할 수 없습니다. 점검 상태는 급여 계산이나 법정 근로시간 확정을 의미하지 않습니다.</p>';
}

// ---- 이번 주 근무시간 ----
const weekLevel=(r,w)=>w.on===false?'':r.expected>w.limit?'over':r.expected>=w.limit-(w.warn??240)?'near':'';
function weekPanel(){
  const w=data.modules.hrAdvanced?.week;if(!w||!orgModuleOn('hr'))return '';
  const bar=r=>{const at=x=>Math.min(100,x/w.limit*100).toFixed(1);return '<span class="week-bar '+weekLevel(r,w)+'" aria-hidden="true"><i style="width:'+at(r.expected)+'%"></i><b style="width:'+at(r.recorded)+'%"></b></span>'};
  const top=w.limit/60+'시간',words=r=>w.on===false?'—':r.expected>w.limit?'<span class="status rejected">'+top+' 넘음</span>':weekLevel(r,w)?'<span class="status pending">'+top+' 가까움</span>':'여유 '+duration(w.limit-r.expected);
  return '<section class="panel"><h2>이번 주 근무시간</h2><p class="muted">'+dayLabel(w.start)+' ~ '+dayLabel(w.end)+'</p>'+
    '<div class="tight-table">'+table(['직원','이번 주 예상','상태','지금까지',top+' 기준'],[...w.rows].sort((a,b)=>b.expected-a.expected).map(r=>[esc(name(r.user_id))+(r.shift?'<br><small class="muted">교대 근무</small>':''),r.shift&&!r.rostered?'기록만 집계':duration(r.expected),words(r),duration(r.recorded),bar(r)]))+'</div>'+
    '<p class="muted">출퇴근 기록에서 휴게시간을 빼고, 남은 근무일의 정해진 시간과 신청한 초과근무를 더한 추정입니다. 밤을 넘긴 근무는 시작한 날의 주로 셉니다. 교대 근무자의 남은 근무는 근무표에 적은 날만 셉니다. 근무시간, 쉬는 날, 한도는 기관 설정의 근무 규칙에서 바꿉니다. 1주 52시간 한도는 직원 5명 이상 기관에 적용됩니다.</p></section>';
}
// ---- 입사일로 연차 계산 ----
// 입사일 기준이면 직원마다 해가 다르므로 지금 기간을, 1월 1일 기준이면 조회하는 해를 보여 준다.
const hireBasis=()=>orgSettingsNow().leaveRule?.basis==='hire';
const leaveYearFor=(id,year)=>{const hire=hireBasis()&&data.modules.hrAdvanced?.leaveHires?.find(h=>h.user_id===id)?.hire_date,today=koreaToday(),day=hrMonth===today.slice(0,7)?today:hrMonth+'-01';return hire?Number(day.slice(0,4))-(day.slice(5)<hire.slice(5)?1:0):year};
const leaveGap=year=>(data.modules.leavePlan?.rows||[]).filter(r=>hireBasis()?r.current:r.year===year).map(r=>({...r,now:data.modules.hrAdvanced.balances.find(b=>b.user_id===r.user_id&&b.year===r.year)}));
function leavePlanPanel(year){
  const plan=data.modules.leavePlan;if(!plan||!orgModuleOn('hr'))return '';
  const people=data.members.filter(m=>m.role!=='retired'),hired=id=>plan.hires.find(h=>h.user_id===id)?.hire_date||'';
  const rows=leaveGap(year),days=min=>+(min/plan.perDay).toFixed(2)+'일';
  const list=rows.length?form('hr_leave_grant','<input type="hidden" name="year" value="'+year+'">'+'<div class="tight-table">'+table(['직원','계산한 연차','지금 부여','입사일'],rows.map(r=>{
    const now=r.now?.allocated,used=(r.now?.approved||0)+(r.now?.pending||0),less=r.minutes<used,start=hired(r.user_id);
    return ['<label class="check-name"><input type="checkbox" name="grant:'+esc(r.user_id)+'"'+(less||now===r.minutes?' disabled':now==null||now<r.minutes?' checked':'')+'> '+esc(name(r.user_id))+'</label>',
      r.days+'일'+(r.partTime?'<br><small class="muted">시간제 '+duration(r.minutes)+'</small>':''),(now==null?'미설정':r.partTime?duration(now):days(now))+(less?'<br><small class="muted">이미 쓴 연차보다 적어 바꿀 수 없습니다</small>':now===r.minutes?'<br><small class="muted">같음</small>':now>r.minutes?'<br><small class="muted">지금이 더 많습니다</small>':''),esc(start)+(hireBasis()?'<br><small class="muted">'+r.year+start.slice(4)+'부터 1년</small>':'')]}))+'</div>',
    '고른 직원에게 '+(hireBasis()?'':year+'년 ')+'연차 부여'):plan.hires.length?'<p class="muted">올해와 내년 연차만 계산합니다. 조회 월을 바꿔 주세요.</p>':'';
  return boxDetails('입사일로 연차 계산',
    '<p>입사일을 저장하면 연차 일수를 계산합니다. 값을 확인하고 부여를 눌러야 반영됩니다.'+(hireBasis()?' 이미 연차를 쓴 직원의 입사일을 고치면 잔액이 달라질 수 있습니다.':'')+'</p>'+
    form('hr_hire_save','<div class="form-grid">'+people.map(m=>'<label>'+esc(m.name)+' 입사일<input type="date" name="hire:'+esc(m.user_id)+'" value="'+esc(hired(m.user_id))+'"></label>').join('')+'</div>','입사일 저장')+
    (list?'<h3 class="gap-top">'+(hireBasis()?'지금 기간의':year+'년')+' 연차</h3>'+list:'')+
    '<details class="gap-top"><summary>계산 방법</summary><ul><li>'+(hireBasis()?'입사일 기준으로':'1월 1일 기준으로')+' 계산하고, 하루는 '+duration(plan.perDay)+'으로 봅니다. 기준과 추가로 주는 날은 기관 설정의 근무 규칙에서 바꿉니다.</li>'+(hireBasis()?'<li>입사하고 1년 동안은 한 달을 채울 때마다 1일씩, 11일까지 생깁니다. 오늘까지 생긴 만큼 셉니다.</li><li>1년이 되는 날 15일이 생기고, 그 뒤 2년마다 1일씩 늘어 25일까지 됩니다.</li>':'<li>입사한 해에는 한 달을 채울 때마다 1일씩 생깁니다. 올해는 오늘까지 생긴 만큼 셉니다.</li><li>다음 해 1월 1일에는 15일을 일한 날만큼 나눠 0.5일 단위로 올리고, 1년이 될 때까지 생기는 월 1일을 더합니다. 그 뒤로는 15일에서 시작해 2년마다 1일씩, 25일까지 늘어납니다.</li><li>입사한 해에 남은 월 1일 연차는 입사 1년이 되는 날까지 쓸 수 있습니다. 해가 바뀌면 직접 더해 주세요.</li><li>퇴직할 때는 입사일 기준으로 다시 계산해 모자란 만큼 정산해야 합니다.</li>')+'<li>출근율 80% 이상과 개근을 지켰다고 봅니다. 휴직과 결근은 계산에 넣지 않으니 아래 "연차 부여량 설정"에서 직접 고쳐 주세요.</li><li>직원별 근무시간을 정한 시간제 직원은 시간에 비례해 줄이고 1시간 미만은 올립니다.</li><li>근로기준법의 연차 규정은 직원 5명 이상 기관에 적용됩니다. 기관 규정이 더 많이 주면 그 규정을 따르세요.</li></ul></details>');
}
function hrTodos(){
  if(!orgModuleOn('hr'))return [];
  const out=[],w=data.modules.hrAdvanced?.week,admin=data.role==='admin',year=Number(koreaToday().slice(0,4));
  for(const r of w?.rows||[])if(weekLevel(r,w))out.push(['근무시간',(r.user_id===data.user.id?'나':name(r.user_id)+'님')+'의 이번 주 '+(r.shift&&!r.rostered?'기록된':'예상')+' 근무 '+duration(r.expected),'1주 '+w.limit/60+(r.expected>w.limit?'시간을 넘습니다':'시간에 가까워졌습니다'),btn('근태 보기','tab','hr')]);
  const short=admin?leaveGap(year).filter(r=>r.minutes>(r.now?.allocated||0)):[];
  if(short.length)out.push(['연차','연차를 더 부여할 직원 '+short.length+'명','입사일로 계산한 연차보다 적게 부여되어 있습니다',btn('확인하기','leave-plan','1')]);
  return out;
}

function renderHrAdvanced(box) {
  void Promise.resolve().then(rosterLoad);
  const details=data.modules.hrAdvanced;
  if(!details)return;
  const admin=data.role==='admin', year=Number(hrMonth.slice(0,4));
  const {balances,corrections,monthly}=details;
  const rows=balances.filter(r=>r.year===leaveYearFor(r.user_id,year));
  const modes={pay:'수당',time_off:'보상휴가',review:'개별 검토'};
  const reports=monthly.filter(r=>r.month===hrMonth);
  const settingsReason=field('설정 사유','reason','maxlength="500"');
  const leaveRows=(admin?data.members:data.members.filter(x=>x.user_id===data.user.id)).map(x=>{
    const r=rows.find(a=>a.user_id===x.user_id);
    const h=(orgSettingsNow().memberHours||[]).find(y=>y.userId===x.user_id)||orgSettingsNow().workHours,day=(clockMinutes(h.end)-clockMinutes(h.start)+1440)%1440-h.breakMinutes,both=n=>+(n/day).toFixed(2)+'일<br><small class="muted">'+duration(n)+'</small>';
    return [esc(x.name),r?.allocated==null?'미설정':both(r.allocated),both(r?.approved||0),
      both(r?.pending||0),r?.remaining==null?'—':both(r.remaining)];
  });
  const on=orgModuleOn('hr'),allocate=admin&&on?boxDetails('연차 부여량 설정',
    form('hr_allocate',choice('직원','userId',memberOpts())+'<div class="form-grid">'+
      field('연도','year','type="number" min="2000" max="2100" value="'+esc(year)+'"')+
      field('연간 총 부여 시간','hours','type="number" min="0" max="8784"')+
      field('추가 분','extra','type="number" min="0" max="59" value="0"')+'</div>'+
      settingsReason+'<p class="muted">기존 부여량을 입력한 연간 총량으로 변경합니다.'+(hireBasis()?' 연도에는 그 기간이 시작하는 해를 넣으세요.':'')+'</p>','부여량 저장')):'';
  const setup=admin&&reports.length?boxDetails('월별 보상 방식 지정 (수당 또는 보상휴가)',
    form('hr_mode',choice('직원','userId',reports.map(x=>[x.user_id,name(x.user_id)]))+
      choice('보상 방식','mode',Object.entries(modes))+settingsReason,'보상 방식 저장')):'';
  const fix=form('hr_correction','<div class="form-grid">'+field('출근일','workDate','type="date"')+
    field('출근 시각','start','type="time"')+field('퇴근 시각 (더 이르면 다음 날)','end','type="time"')+
    '</div>'+area('정정 사유','reason')+approverFields(),'결재 요청');
  const range=(a,b)=>(a?esc(date(a)):'미기록')+' ~ '+(b?esc(date(b)):'미기록');
  const fixes=corrections.filter(r=>r.work_date.startsWith(hrMonth)).map(r=>[
    docLink(r.doc_id,r.work_date),esc(name(r.user_id)),range(r.old_in,r.old_out),range(r.new_in,r.new_out),
    tag(r.status),r.applied_at?esc(date(r.applied_at))+' · '+esc(name(r.applied_by)):
      r.status!=='approved'?'—':admin?btn('반영','hrapply',r.doc_id):'관리자 반영 대기']);
  box.insertAdjacentHTML('beforeend',
    hrSummaryUI(admin)+
    '<section class="panel"><h2>'+(hireBasis()?'연차 잔액 (입사일 기준)':esc(year)+'년 연차 잔액')+'</h2>'+
    table(['직원','총 부여','승인','결재 대기','신청 가능'],leaveRows)+
    '<p class="muted">휴가는 시작일 기준으로 휴게시간을 뺀 만큼 연차에서 차감합니다. 기존 신청도 포함하며 대기분은 반려·회수 시 복원합니다. 부여량이 없으면 관리자가 부여한 뒤 신청할 수 있습니다. 병가처럼 연차가 아닌 휴가는 여기에서 빠지지 않습니다.</p></section>'+leaveUsePanel(year)+leavePlanPanel(year)+allocate+leaveNoticePanel()+
    '<section class="panel"><h2>'+esc(hrMonth)+' 초과근무 보상 현황</h2>'+
    table(['직원','승인 건수','실제 시간','보상 방식'],reports.map(r=>[
      esc(name(r.user_id)),fmt(r.reports),duration(r.minutes),esc(modes[r.mode]||'미지정')]))+
    '<p class="muted">근무 시작 월별 승인된 결과보고만 합산합니다. 수당으로 정한 시간은 급여 초안에 저절로 들어갑니다. 보상휴가로 정했으면 연차 부여량에 직접 더해 주세요.'+(admin&&reports.some(r=>!r.mode)?' <strong>아래에서 보상 방식을 정하지 않은 직원은 급여에 들어가지 않습니다.</strong>':'')+'</p></section>'+setup+
    (on?boxDetails('출퇴근 누락·정정 신청',fix):'')+
    '<section class="panel"><h2>'+esc(hrMonth)+' 출퇴근 정정 내역</h2>'+
    table(['근무일','직원','기존','정정 요청','결재','반영'],fixes)+
    '<p class="muted">승인 후 관리자가 반영합니다. 원본 출퇴근 기록이 바뀌면 다시 신청해 주세요.</p></section>');
}

function hrAdvancedSubmit(b,f) {
  if(b.action==='hr_correction')b.approvers=approversOf(b);
  const picked=prefix=>Object.keys(b).filter(k=>k.startsWith(prefix)).map(k=>[k.slice(prefix.length),b[k]]);
  if(b.action==='leave_cancel')return {action:b.action,docId:b.docId,requestIds:picked('cancel:').map(([id])=>id),reason:b.reason,approvers:approversOf(b)};
  if(b.action==='hr_hire_save'){
    const before=id=>data.modules.leavePlan.hires.find(h=>h.user_id===id)?.hire_date||'';
    const rows=picked('hire:').filter(([id,day])=>day!==before(id)).map(([userId,hireDate])=>({userId,hireDate}));
    const used=hireBasis()&&rows.some(r=>data.modules.hrAdvanced.balances.some(x=>x.user_id===r.userId));
    return {action:b.action,rows,...(used?{confirmed:confirm('연차를 이미 부여했거나 쓴 직원이 있습니다. 입사일을 바꾸면 쓴 연차가 다른 기간으로 옮겨 가 잔액이 달라질 수 있습니다. 저장할까요?')}:{})};
  }
  if(b.action==='hr_leave_grant'){
    const year=Number(b.year);
    return {action:b.action,year,rows:picked('grant:').map(([userId])=>{const at=leaveGap(year).find(r=>r.user_id===userId)?.year??year;return {userId,year:at,version:data.modules.hrAdvanced.balances.find(x=>x.user_id===userId&&x.year===at)?.version||0}})};
  }
  if(b.action==='hr_allocate'){
    b.minutes=Number(b.hours)*60+Number(b.extra);
    b.version=data.modules.hrAdvanced.balances.find(x=>x.user_id===b.userId&&x.year===Number(b.year))?.version||0;
  }
  if(b.action==='hr_mode'){
    b.month=hrMonth;
    b.version=data.modules.hrAdvanced.monthly.find(x=>x.user_id===b.userId&&x.month===hrMonth)?.version||0;
  }
  return b;
}
document.addEventListener('click',e=>{
  const button=e.target.closest('button');if(busy||!button||!('leavePlan'in button.dataset))return;
  hrMonth=koreaToday().slice(0,7);show('hr');
  const box=main.querySelector('form[data-action="hr_leave_grant"]')?.closest('details');if(box){box.open=true;box.scrollIntoView?.({block:'start'})}
});
document.addEventListener('click',e=>{
  const target=e.target.closest('button[data-hrapply]');
  if(!target||busy)return;
  if(confirm('승인된 시각으로 출퇴근 기록을 변경할까요?'))action({action:'hr_correction_apply',id:target.dataset.hrapply});
});

document.addEventListener('click',async e=>{
  const button=e.target.closest('button[data-hrsummary-query],button[data-hrsummary-export]');
  if(!button||busy)return;
  const panel=button.closest('[data-hrsummary-panel]'),out=panel?.querySelector('[data-hrsummary-result]');
  if(!out)return;
  const scope=()=>JSON.stringify([org,hrMonth,data.user.id,data.role]);
  if(button.hasAttribute('data-hrsummary-export')){
    const stored=hrSummarySnapshots.get(panel);
    if(!stored||stored.scope!==scope())return;
    const snapshot=stored.snapshot;
    const url=URL.createObjectURL(new Blob([hrSummaryCsv(snapshot)],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='복지온_월말근태_'+snapshot.month+'.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    return;
  }
  const requested=scope(),month=hrMonth;
  hrSummarySnapshots.delete(panel);
  button.disabled=true;out.textContent='월 집계 자료를 조회하고 있습니다.';
  try{
    const snapshot=await api({action:'hr_month_summary',month});
    if(!panel.isConnected||requested!==scope())return;
    hrSummarySnapshots.set(panel,{scope:requested,snapshot});
    out.innerHTML=hrSummaryResult(snapshot);
  }catch(err){
    if(panel.isConnected&&requested===scope())out.textContent=err.message||'월 집계 조회를 다시 시도해 주세요.';
  }finally{button.disabled=false}
});

document.addEventListener('click',async e=>{
 const button=e.target.closest('button[data-hrclose]');if(!button||busy)return;
 const panel=button.closest('[data-hrsummary-panel]'),stored=hrSummarySnapshots.get(panel);
 const reason=panel?.querySelector('[data-hrclose-reason]')?.value.trim();
 if(!stored||stored.scope!==JSON.stringify([org,hrMonth,data.user.id,data.role])||data.role!=='admin')return;
 if(!reason){say('마감·재개 사유를 입력해 주세요.');return}
 if(!confirm(button.dataset.hrclose==='hr_month_close'?'이달 근태 기록을 마감하고 변경을 제한할까요?':'근태 마감을 재개하고 기록 변경을 허용할까요?'))return;
 busy=true;button.disabled=true;
 try{
  await api({action:button.dataset.hrclose,month:stored.snapshot.month,version:stored.snapshot.closure.version,reason});
  const snapshot=await api({action:'hr_month_summary',month:stored.snapshot.month});
  if(panel.isConnected&&stored.scope===JSON.stringify([org,hrMonth,data.user.id,data.role])){
    hrSummarySnapshots.set(panel,{scope:stored.scope,snapshot});
    panel.querySelector('[data-hrsummary-result]').innerHTML=hrSummaryResult(snapshot);
  }
  say('근태 마감 상태를 변경했습니다.');
 }catch(err){say(err.message)}finally{busy=false;button.disabled=false}
});
