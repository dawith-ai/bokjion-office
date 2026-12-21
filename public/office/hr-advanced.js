function renderHrAdvanced(box) {
  const details=data.modules.hrAdvanced;
  if(!details)return;
  const admin=data.role==='admin', year=Number(hrMonth.slice(0,4));
  const {balances,corrections,monthly}=details;
  const rows=balances.filter(r=>r.year===year);
  const modes={pay:'수당',time_off:'보상휴가',review:'개별 검토'};
  const reports=monthly.filter(r=>r.month===hrMonth);
  const settingsReason=field('설정 사유','reason','maxlength="500"');
  const leaveRows=(admin?data.members:data.members.filter(x=>x.user_id===data.user.id)).map(x=>{
    const r=rows.find(a=>a.user_id===x.user_id);
    return [esc(x.name),r?.allocated==null?'미설정':duration(r.allocated),duration(r?.approved||0),
      duration(r?.pending||0),r?.remaining==null?'—':duration(r.remaining)];
  });
  const allocate=admin?boxDetails('연차 부여량 설정',
    form('hr_allocate',choice('직원','userId',memberOpts())+'<div class="form-grid">'+
      field('연도','year','type="number" min="2000" max="2100" value="'+esc(year)+'"')+
      field('연간 총 부여 시간','hours','type="number" min="0" max="8784"')+
      field('추가 분','extra','type="number" min="0" max="59" value="0"')+'</div>'+
      settingsReason+'<p class="muted">기존 부여량을 입력한 연간 총량으로 변경합니다.</p>','부여량 저장')):'';
  const setup=admin&&reports.length?boxDetails('월별 보상 방식 지정',
    form('hr_mode',choice('직원','userId',reports.map(x=>[x.user_id,name(x.user_id)]))+
      choice('보상 방식','mode',Object.entries(modes))+settingsReason,'보상 방식 저장')):'';
  const fix=form('hr_correction','<div class="form-grid">'+field('출근일','workDate','type="date"')+
    field('출근 시각','start','type="time"')+field('퇴근 시각 (더 이르면 다음 날)','end','type="time"')+
    '</div>'+area('정정 사유','reason')+approverFields(),'정정 상신');
  const range=(a,b)=>(a?esc(date(a)):'미기록')+' ~ '+(b?esc(date(b)):'미기록');
  const fixes=corrections.filter(r=>r.work_date.startsWith(hrMonth)).map(r=>[
    docLink(r.doc_id,r.work_date),esc(name(r.user_id)),range(r.old_in,r.old_out),range(r.new_in,r.new_out),
    tag(r.status),r.applied_at?esc(date(r.applied_at))+' · '+esc(name(r.applied_by)):
      r.status!=='approved'?'—':admin?btn('반영','hrapply',r.doc_id):'관리자 반영 대기']);
  box.insertAdjacentHTML('beforeend',
    '<section class="panel"><h2>'+esc(year)+'년 연차 잔액</h2>'+
    table(['직원','총 부여','승인','결재 대기','신청 가능'],leaveRows)+
    '<p class="muted">휴가는 시작일 기준으로 휴게시간을 뺀 만큼 연차에서 차감합니다. 기존 신청도 포함하며 대기분은 반려·회수 시 복원합니다. 부여량이 없으면 관리자 설정 후 신청할 수 있습니다.</p></section>'+allocate+
    '<section class="panel"><h2>'+esc(hrMonth)+' 초과근무 보상 현황</h2>'+
    table(['직원','승인 건수','실제 시간','보상 방식'],reports.map(r=>[
      esc(name(r.user_id)),fmt(r.reports),duration(r.minutes),esc(modes[r.mode]||'미지정')]))+
    '<p class="muted">근무 시작 월별 승인된 결과보고만 합산합니다. 보상 방식은 관리용 분류입니다. 수당 계산·지급이나 보상휴가 부여는 별도로 처리해 주세요.</p></section>'+setup+
    boxDetails('출퇴근 누락·정정 신청',fix)+
    '<section class="panel"><h2>'+esc(hrMonth)+' 출퇴근 정정 내역</h2>'+
    table(['근무일','직원','기존','정정 요청','결재','반영'],fixes)+
    '<p class="muted">승인 후 관리자가 반영합니다. 원본 출퇴근 기록이 바뀌면 다시 신청해 주세요.</p></section>');
}

function hrAdvancedSubmit(b,f) {
  if(b.action==='hr_correction')b.approvers=[b.approver1,b.approver2].filter(Boolean);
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
  const target=e.target.closest('button[data-hrapply]');
  if(!target||busy)return;
  if(confirm('승인된 시각으로 출퇴근 기록을 변경할까요?'))action({action:'hr_correction_apply',id:target.dataset.hrapply});
});
