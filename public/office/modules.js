/* The work screens use the same authenticated API and approval records as the office. */
let fiscalYear=new Date().getFullYear(),projectFilter='',hrMonth=new Date(Date.now()+9*3600000).toISOString().slice(0,7),hrType='overtime';
const fmt=x=>Number(x||0).toLocaleString('ko-KR'),sum=xs=>xs.reduce((a,b)=>a+Number(b||0),0),pct=(x,y)=>y?(x/y*100).toFixed(1)+'%':'—',duration=m=>Math.floor(m/60)+'시간 '+m%60+'분';
const field=(label,n,attrs='')=>'<label>'+label+'<input name="'+n+'" '+attrs+' required></label>';
const choice=(label,n,opts,required=true,selected='')=>'<label>'+label+'<select name="'+n+'" '+(required?'required':'')+'><option value="">선택</option>'+opts.map(([v,t])=>'<option value="'+esc(v)+'"'+(selected&&v===selected?' selected':'')+'>'+esc(t)+'</option>').join('')+'</select></label>';
const memberOpts=()=>data.members.filter(m=>m.role!=='retired').map(m=>[m.user_id,memberLabel(m.user_id)]);
const canApprove=m=>['admin','manager','finance'].includes(m.role);
// 후보가 한 명이면 미리 골라 두고 2차 칸을 그리지 않는다. 기본 결재선은 앞의 두 명까지 채운다.
// 기본 결재선이 세 단계 이상이면 그만큼 칸을 늘린다. 줄이면 마지막 결재자가 소리 없이 빠진다.
const approverFields=(picked,coop=[])=>{const opts=approverCandidates().map(m=>[m.user_id,memberLabel(m.user_id)]),usual=picked||(opts.length===1?[opts[0][0]]:defaultChainFor(data.user.id)),steps=opts.length===1?1:Math.max(2,usual.length);return '<div data-approver-box>'+(steps>1?linePicker():'')+'<div class="form-grid">'+Array.from({length:steps},(_,i)=>choice(steps===1?'결재자':(i+1)+'차 결재자'+(i?' (선택)':''),'approver'+(i+1),opts,!i,usual[i]).replace(/<\/label>$/,'</label>'+(i<steps-1?coopCheck('data-coop-step="'+(i+1)+'"',coop.includes(usual[i])):''))).join('')+'</div>'+(steps>1?coopHelp+lineSaver():'')+(opts.length?'':data.role==='admin'?'<p class="muted">기관 설정에서 기관장을 지정하면 혼자서도 문서를 올릴 수 있습니다.</p><button type="button" data-tab="settings" data-org-start="approval">기관 설정 열기</button>':'<p class="muted">결재할 사람이 아직 없습니다. 관리자에게 알려 주세요.</p>')+'</div>'};
const approversOf=b=>[1,2,3,4,5,6,7,8].map(i=>b['approver'+i]).filter(Boolean);
// 메뉴를 꺼도 남은 일은 이 화면에서 끝낸다. 새로 시작하는 폼 자리에만 안내를 둔다.
const moduleOffNote='<p class="notice">기관에서 쓰지 않는 메뉴입니다. 남은 일만 처리할 수 있습니다.</p>';
const clock=m=>String(Math.floor(m/60)%24).padStart(2,'0')+':'+String(m%60).padStart(2,'0'),clockMinutes=x=>{const [h,m]=x.split(':');return h*60+ +m};
// 반차 두 번이 하루와 같도록, 휴게시간을 뺀 근무시간을 반으로 나눈다.
function leaveTimes(part){const {start,end,breakMinutes}=workDefaults(),half=Math.floor(((clockMinutes(end)-clockMinutes(start)+1440)%1440-breakMinutes)/2);return part==='am'?{start,end:clock(clockMinutes(start)+half),breakMinutes:0}:part==='pm'?{start:clock((clockMinutes(end)-half+1440)%1440),end,breakMinutes:0}:{start,end,breakMinutes}}
function hrTimes(type){const {end}=workDefaults();return type==='leave'?leaveTimes('full'):{start:end,end:clock(clockMinutes(end)+120),breakMinutes:0}}
// 종일과 반차는 기관 근무시간으로 정해지므로 시간 칸을 감춘다.
// 교대 근무자는 날마다 시간이 달라 늘 직접 적는다.
const leaveShift=()=>(orgSettingsNow().shiftWorkers||[]).includes(data.user.id),leaveShiftNote='그날 근무표의 시작과 종료 시각, 휴게시간을 적으세요.';
const leavePart=f=>leaveShift()||f.dataset.leaveCustom?'custom':['full','am','pm'].find(p=>Object.entries(leaveTimes(p)).every(([k,v])=>String(f.elements[k].value)===String(v)))||'custom';
const leaveWhen=t=>t.start+'부터 '+t.end+'까지 쉽니다.';
function fillLeave(f,part){if(part==='custom'){f.dataset.leaveCustom='1';return}delete f.dataset.leaveCustom;const t=leaveTimes(part);for(const k of ['start','end','breakMinutes'])f.elements[k].value=t[k];delete f.elements.breakMinutes.dataset.edited}
const area=(label,n)=>'<label>'+label+'<textarea name="'+n+'" maxlength="2000" required></textarea></label>';
const submit=(label)=>'<div class="actions"><button class="primary">'+label+'</button></div>';
const form=(action,html,button)=>'<form data-action="'+action+'" class="workform">'+html+submit(button)+'</form>';
const boxDetails=(title,html)=>'<details class="panel work-details"><summary>'+title+'</summary>'+html+'</details>';
const table=(headers,rows)=>'<div class="table-scroll" tabindex="0" role="region" aria-label="표 가로 스크롤"><table class="ledger"><thead><tr>'+headers.map(h=>'<th scope="col">'+h+'</th>').join('')+'</tr></thead><tbody>'+(rows.length?rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+headers.length+'" class="empty">등록된 데이터가 없습니다.</td></tr>')+'</tbody></table></div>';
const pName=id=>data.modules.projects.find(x=>x.id===id)?.name||'사업';
const bName=id=>{let x=data.modules.budgets.find(x=>x.id===id);return x?pName(x.project_id)+' / '+x.account+' / '+x.fund:'예산 항목'};
const btn=(t,k,v,cl='')=>'<button class="'+cl+'" data-'+k+'="'+esc(v)+'">'+t+'</button>';
const docLink=(id,title)=>data.documents.some(d=>d.id===id)?'<button class="doc-link" data-doc="'+esc(id)+'" aria-label="결재 문서 열기: '+esc(title)+'">'+esc(title)+'</button>':esc(title);
function relatedModule(doc){const exp=data.modules?.expenses?.find(x=>x.doc_id===doc.id),days=(data.modules?.hr||[]).filter(x=>x.doc_id===doc.id),hr=days[0]&&{...days.at(-1),minutes:sum(days.map(x=>x.minutes))};const resolution=data.modules?.accounting?.find(x=>x.doc_id===doc.id),review=data.modules?.metricReviews?.find(x=>x.doc_id===doc.id),correction=data.modules?.hrAdvanced?.corrections?.find(x=>x.doc_id===doc.id);const accountingOn=orgModuleOn('accounting'),hrOn=orgModuleOn('hr');if(resolution)return '<p class="row muted">연결 업무: 수입·지출 결의 '+btn('회계 열기','tab','accounting')+'</p>';if(review)return '<p class="row muted">연결 업무: 성과 검토 버전 '+esc(review.version)+' '+btn('성과관리 열기','tab','performance')+'</p>';if(correction)return '<p class="row muted">연결 업무: 출퇴근 정정 '+esc(correction.work_date)+' '+btn('근태 열기','tab','hr')+'</p>';return exp?'<p class="row muted">연결 업무: '+esc(bName(exp.line_id))+' · '+fmt(exp.amount)+'원 '+(accountingOn&&readyExpenseRequests().some(r=>r.id===exp.id)&&['admin','finance'].includes(data.role)?btn('지출 결의 작성','flow-expense',exp.id):btn('예산·지출 열기','tab','budget'))+'</p>':hr?leaveDocNote(days)+'<p class="row muted">연결 업무: '+(hr.type==='leave'?esc(leaveName(hr))+' ':'')+''+esc(hr.work_date)+(days.length>1?'부터 근무일 '+days.length+'일':'')+' · '+duration(hr.minutes)+' '+(hrOn&&eligibleResultRequests().some(r=>r.id===hr.id)?btn('결과보고 작성','flow-hr',hr.id):(leaveCancelButton(days)||btn('근태 내역 열기','tab','hr')))+'</p>':''}
const tag=s=>'<span class="status '+esc(s)+'">'+esc(statuses[s]||s)+'</span>';
const yearProjectFilters=()=>'<div class="filterbar"><label>회계연도<select data-filter="year">'+[...new Set([new Date().getFullYear()-1,new Date().getFullYear(),new Date().getFullYear()+1,fiscalYear,...data.modules.projects.map(x=>x.year)])].sort((a,b)=>b-a).map(y=>'<option '+(y===fiscalYear?'selected':'')+'>'+y+'</option>').join('')+'</select></label><label>사업<select data-filter="project"><option value="">전체 사업</option>'+data.modules.projects.filter(p=>p.year===fiscalYear).map(p=>'<option value="'+esc(p.id)+'" '+(p.id===projectFilter?'selected':'')+'>'+esc(p.code+' '+p.name)+'</option>').join('')+'</select></label><button data-export="'+tab+'">CSV 내보내기</button></div>';
function scopeERP(){let p=data.modules.projects.filter(x=>x.year===fiscalYear&&(!projectFilter||x.id===projectFilter));let ids=new Set(p.map(x=>x.id));let b=data.modules.budgets.filter(x=>ids.has(x.project_id)),bid=new Set(b.map(x=>x.id));return {p,b,m:data.modules.metrics.filter(x=>ids.has(x.project_id)),e:data.modules.expenses.filter(x=>bid.has(x.line_id))}}
function monthInputs(values,key){return values.map((v,i)=>'<td><input class="month-value" type="number" min="0" max="1000000000" name="'+key+i+'" aria-label="'+(i+1)+'월 '+(key==='p'?'목표':'실적')+'" value="'+v+'" required></td>').join('')}
function gridMonths(plan,actual=null){return '<div class="table-scroll" tabindex="0" role="region" aria-label="표 가로 스크롤"><table class="ledger month-grid"><thead><tr><th>구분</th>'+Array.from({length:12},(_,i)=>'<th>'+(i+1)+'월</th>').join('')+'</tr></thead><tbody><tr><th scope="row">목표</th>'+monthInputs(plan,'p')+'</tr>'+(actual?'<tr><th scope="row">실적</th>'+monthInputs(actual,'a')+'</tr>':'')+'</tbody></table></div><p class="muted">엑셀의 가로 12개월 값을 복사해 첫 칸부터 붙여넣을 수 있습니다.</p>'}
function renderModule(box){
 const d=data.modules,finance=['admin','finance'].includes(data.role),manager=['admin','manager'].includes(data.role);
 if(['erp','budget','performance'].includes(tab)){
  const on=tab==='erp'?orgModuleOn('budget')||orgModuleOn('performance'):orgModuleOn(tab);
  const {p,b,m,e}=scopeERP(),projects=p.map(x=>[x.id,x.code+' '+x.name]),lines=b.map(x=>[x.id,bName(x.id)+' · 가용 '+fmt(x.current-x.reserved-x.spent)+'원']);
  if(tab==='erp'){
   const current=sum(b.map(x=>x.current)),spent=sum(b.map(x=>x.spent)),reserve=sum(b.map(x=>x.reserved));
   box.innerHTML='<div class="panel"><div class="row"><h2>사업·예산 현황</h2><div class="actions">'+btn('예산·지출','tab','budget')+btn('월별 실적','tab','performance')+'</div></div>'+yearProjectFilters()+'<div class="flat-stats"><div>예산 현액<strong>'+fmt(current)+'원</strong></div><div>집행액<strong>'+fmt(spent)+'원</strong></div><div>결재·미집행 예약<strong>'+fmt(reserve)+'원</strong></div><div>가용 예산<strong>'+fmt(current-spent-reserve)+'원</strong></div></div>'+table(['사업','예산 현액','집행액','집행률','성과지표별 달성률'],p.map(x=>{const bl=b.filter(l=>l.project_id===x.id),me=m.filter(z=>z.project_id===x.id),c=sum(bl.map(l=>l.current)),s=sum(bl.map(l=>l.spent));return [esc(x.code+' '+x.name),fmt(c),fmt(s),pct(s,c),me.length?me.map(z=>esc(z.name)+' '+pct(sum(z.actual),sum(z.plan))).join('<br>'):'미등록']}))+'<p class="muted">성과지표마다 단위가 달라 사업 전체를 임의의 하나의 달성률로 합산하지 않습니다. 집행은 회계 담당자의 집행 확인 기준입니다.</p></div>'+
   (!on?moduleOffNote:((manager||finance)?boxDetails('사업 등록',form('project_create','<div class="form-grid">'+field('회계연도','year','type="number" min="2000" max="2100" value="'+fiscalYear+'"')+field('사업 코드','code','maxlength="40" placeholder="예: S01"')+field('사업명','name','maxlength="100" placeholder="예: 경로식당"')+choice('사업 담당자','owner',memberOpts())+'</div>','사업 등록')):'')+yearCopyUI());
  }else if(tab==='budget'){
   box.innerHTML='<div class="panel"><h2>예산·지출 관리</h2>'+(!on?moduleOffNote:!p.length?'<p class="notice">이 회계연도에 사업이 없습니다. 사업을 먼저 등록해야 예산을 편성할 수 있습니다.</p><button data-setup-target="erp" data-setup-form="project_create">사업 등록으로 이동</button>':!b.length?'<p class="notice">사업은 등록됐지만 예산 항목이 없습니다. 회계 담당자 또는 관리자가 본예산을 먼저 편성해야 지출 품의를 올릴 수 있습니다.</p>':'')+yearProjectFilters()+table(['사업 / 과목','재원','본예산','현액','예약','집행','가용'],b.map(x=>[esc(pName(x.project_id)+' / '+x.account),esc(x.fund),fmt(x.original),fmt(x.current),fmt(x.reserved),fmt(x.spent),fmt(x.current-x.reserved-x.spent)]))+'</div>'+
   (!on?'':(finance?'<div class="actions"><button type="button" data-migration-open="budgets">엑셀에서 예산 가져오기</button></div>'+boxDetails('본예산 편성',form('budget_create','<div class="form-grid">'+choice('세부사업','projectId',projects)+field('과목 (관·항·목 등)','account','maxlength="100" placeholder="사업비 / 급식비"')+field('재원 (필수)','fund','maxlength="80" placeholder="보조금 / 지정후원금 등"')+field('본예산 (원)','amount','type="number" min="0" max="1000000000000"')+'</div>','예산 등록'))+
   boxDetails('예산 증액·감액',form('budget_change',choice('예산 항목','lineId',lines)+field('증감액 (원, 감액은 음수)','delta','type="number" min="-1000000000000" max="1000000000000"')+area('변경 사유','reason'),'변경 저장'))+transferUI(lines):'')+
   boxDetails('지출 품의 작성',helpHint('돈을 쓰기 전에 허락을 구하는 문서입니다. 급해서 먼저 샀으면 까닭을 적고 영수증을 붙이세요.','buy')+form('expense_submit',choice('예산 항목 (재원 포함)','lineId',lines)+'<div class="form-grid">'+field('지출 예정일','expenseDate','type="date"')+field('금액 (원)','amount','type="number" min="1" max="1000000000000"')+'</div>'+field('제목','title','maxlength="150"')+area('지출 목적','reason')+fileBox('견적서·영수증 붙이기 (선택)','아직 사지 않았으면 견적서나 상품 화면을, 이미 샀으면 영수증 사진을 붙입니다. 결재가 끝난 뒤에도 이 문서를 열어 더 붙일 수 있습니다.')+approverFields(),'결재 요청')))+
   '<div class="panel"><h2>지출 품의 · 집행</h2>'+table(['예정일','품의','항목','금액','상태','처리'],e.map(x=>[esc(x.expense_date),docLink(x.doc_id,x.title),esc(bName(x.line_id)),fmt(x.amount),x.paid_at?'<span class="status">집행 확인</span>':tag(x.status),finance&&orgModuleOn('accounting')&&readyExpenseRequests().some(r=>r.id===x.id)?btn('결의 작성','flow-expense',x.id):finance&&x.status==='approved'&&!x.paid_at?btn('결의 상태','tab','accounting'):'—']))+'<p class="muted">승인된 품의를 회계 메뉴에서 지출 결의로 올리고, 결의까지 승인되면 실제 지급을 확인합니다. 송금 자체는 하지 않습니다. 품의를 올리면 바로 예산을 예약하며 반려·회수하면 가용액이 복구됩니다.</p></div>'+
   (finance?'<div class="panel"><h2>최근 예산 변경 기록</h2>'+table(['항목','증감액','사유','처리일'],d.changes.filter(x=>b.some(z=>z.id===x.line_id)).map(x=>[esc(bName(x.line_id)),fmt(x.delta),esc(x.reason),esc(date(x.created_at))]))+'</div>':'');
  }else{
   box.innerHTML='<div class="panel"><h2>사업 성과관리</h2>'+(!on?moduleOffNote:!p.length?'<p class="notice">사업 등록 후 월별 성과 목표를 설정하세요.</p><button data-setup-target="erp" data-setup-form="project_create">사업 등록으로 이동</button>':'')+yearProjectFilters()+table(['사업','지표','단위','연간 목표','실적 누계','달성률'],m.map(x=>[esc(pName(x.project_id)),esc(x.name),esc(x.unit),fmt(sum(x.plan)),fmt(sum(x.actual)),pct(sum(x.actual),sum(x.plan))]))+'</div>'+
   (!on?'':boxDetails('성과지표 · 월별 목표 등록',form('metric_create','<div class="form-grid">'+choice('사업','projectId',projects.filter(([id])=>manager||d.projects.find(x=>x.id===id).owner_id===data.user.id))+field('지표명','name','maxlength="100" placeholder="예: 급식 제공 인원"')+field('단위','unit','maxlength="30" placeholder="명, 건, 회"')+'</div>'+gridMonths(Array(12).fill(0)),'목표 등록')))+
   m.map(x=>{const editable=on&&(manager||d.projects.find(z=>z.id===x.project_id)?.owner_id===data.user.id);return '<details class="panel work-details" data-metric="'+esc(x.id)+'"><summary>'+esc(pName(x.project_id)+' · '+x.name)+' <span class="muted">'+fmt(sum(x.actual))+' / '+fmt(sum(x.plan))+' '+esc(x.unit)+'</span></summary>'+(editable?form('metric_save','<input type="hidden" name="id" value="'+esc(x.id)+'"><input type="hidden" name="version" value="'+x.version+'">'+gridMonths(x.plan,x.actual),'월별 목표·실적 저장'):table(['구분',...Array.from({length:12},(_,i)=>(i+1)+'월')],[['목표',...x.plan.map(fmt)],['실적',...x.actual.map(fmt)]]))+metricReviewUI(x,editable)+'</details>'}).join('')+'<p class="muted">월별 수치는 합산형 지표용입니다. 실인원 중복 제거⁠·⁠만족도 평균 등 별도 산식은 후속 개발 대상입니다. 실적은 저장 버전별로 검토를 요청할 수 있습니다.</p>';
  }
  const first=box.querySelector?.('details:has(form[data-action="'+(tab==='erp'?'project_create':tab==='budget'?'budget_create':'metric_create')+'"])');
  if(first&&((tab==='erp'&&!p.length)||(tab==='budget'&&p.length&&!b.length)||(tab==='performance'&&p.length&&!m.length)))first.open=true;
  return;
 }
 if(tab==='hr'){
  const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10),my=d.hr.filter(x=>x.user_id===data.user.id),todayRec=clockState().rec;
  const monthRows=d.hr.filter(x=>x.work_date.startsWith(hrMonth)),approved=monthRows.filter(x=>x.type==='report'&&x.status==='approved'&&x.user_id===data.user.id),unreported=my.filter(x=>x.type==='overtime'&&x.status==='approved'&&!my.some(r=>r.parent_id===x.id&&['pending','approved'].includes(r.status)));
  const on=orgModuleOn('hr'),times=hrTimes(hrType);
  if(!on&&unreported.length)hrType='report';
  const typeName={overtime:'초과근무 신청',report:'초과근무 결과보고',leave:'휴가 신청'};
  box.innerHTML='<div class="panel"><div class="row"><div><h2>나의 근태</h2><p class="muted">'+today+' (한국 시간)</p></div><div class="actions">'+(clockButtons()||(todayRec?'<span class="status">오늘 근무 기록 완료</span>':''))+'</div></div><div class="flat-stats"><div>출근<strong>'+(todayRec?esc(date(todayRec.check_in)):'미기록')+'</strong></div><div>퇴근<strong>'+(todayRec?.check_out?esc(date(todayRec.check_out)):'미기록')+'</strong></div><div>승인된 초과근무 결과 ('+esc(hrMonth)+')<strong>'+duration(sum(approved.map(x=>x.minutes)))+'</strong></div><div>결과보고 대기<strong>'+unreported.length+'건</strong></div></div></div>'+weekPanel()+rosterSection()+
  '<div class="panel"><h2>근태 신청</h2>'+(!on&&!unreported.length?moduleOffNote:(!on?moduleOffNote:'<div class="subtabs">'+Object.entries(typeName).map(([k,v])=>'<button data-hrtype="'+k+'" aria-pressed="'+(hrType===k)+'">'+v+'</button>').join('')+'</div>')+
  (hrType==='report'&&!unreported.length?'<p class="empty">결과보고할 승인된 초과근무 신청이 없습니다.</p>':form('hr_submit','<input type="hidden" name="type" value="'+hrType+'">'+(hrType==='report'?choice('승인된 초과근무 신청','parentId',unreported.map(x=>[x.id,x.work_date+' · '+duration(x.minutes)])):'')+(hrType==='leave'?leaveKindField()+(leaveShift()?'':'<div class="actions" role="group" aria-label="휴가 시간">'+[['full','종일'],['am','오전 반차'],['pm','오후 반차'],['custom','시간 정하기']].map(([k,v])=>'<button type="button" data-leave-part="'+k+'" aria-pressed="'+(k==='full')+'">'+v+'</button>').join('')+'</div>'):'')+'<div class="form-grid">'+field(hrType==='leave'?'휴가일 (여러 날이면 첫날)':'근무일','workDate','type="date" value="'+today+'"')+(hrType==='leave'?'<label>끝나는 날 (하루면 비움)<input name="endDate" type="date"></label>':'')+(field('시작 시각','start','type="time" value="'+times.start+'"')+field('종료 시각 (다음 날이면 더 이른 시각)','end','type="time" value="'+times.end+'"')+field('휴게시간 (분)','breakMinutes','type="number" min="0" max="1439" list="break-options" value="'+times.breakMinutes+'"')).replaceAll('<label>',hrType==='leave'&&!leaveShift()?'<label hidden>':'<label>')+'<datalist id="break-options"><option value="0">없음</option><option value="30">30분</option><option value="60">1시간</option></datalist>'+'</div>'+(hrType==='leave'?'<p class="muted" data-leave-days aria-live="polite">'+(leaveShift()?leaveShiftNote:leaveWhen(times))+'</p>':'')+area(hrType==='report'?'실제 수행 내용':'신청 사유','reason')+(hrType==='leave'?fileBox('증빙 붙이기 (선택)','청첩장, 예비군 통지서 같은 서류입니다. 병명이 적힌 서류는 붙이지 말고 결재할 분에게 직접 보여 주세요.'):'')+approverFields(),'결재 요청')))+'</div>'+leaveCancelPanel()+
  '<div class="panel"><div class="row"><h2>'+(data.role==='admin'?'기관':'내가 참여한')+' 근태 신청 현황</h2><button data-export="hr">CSV 내보내기</button></div><label>조회 월<input type="month" data-filter="hrmonth" value="'+esc(hrMonth)+'"></label>'+table(['근무일','직원','구분','시간','결재','관련 신청'],monthRows.map(x=>[esc(x.work_date),esc(name(x.user_id)),docLink(x.doc_id,x.type==='leave'?'휴가 · '+leaveName(x):typeName[x.type]),duration(x.minutes),leaveState(x),x.parent_id?esc(d.hr.find(r=>r.id===x.parent_id)?.work_date||''):'—']))+'<p class="muted">승인된 결과보고의 실제 시간만 초과근무 합계에 들어갑니다. 휴가는 기관이 직접 설정한 배정 시간의 범위에서 신청하고, 승인된 시간만 차감합니다. 연차가 아닌 휴가는 연차에서 빠지지 않습니다.</p></div>'+
  '<div class="panel"><h2>출퇴근 기록</h2><div data-attendance>'+(attendanceShort()?'<p class="muted" role="status">'+esc(hrMonth)+' 기록을 불러오는 중입니다.</p>':attendanceTable(d.attendance.filter(x=>x.work_date.startsWith(hrMonth))))+'</div><p class="muted">체류 시간은 출퇴근 간격이며 휴게시간을 공제한 근로시간이 아닙니다.</p></div>';
  if(attendanceShort())void attendanceLoad();
 }
}
const attendanceTable=rows=>table(['일자','직원','출근','퇴근','체류 시간'],rows.map(x=>[esc(x.work_date),esc(name(x.user_id)),esc(date(x.check_in)),x.check_out?esc(date(x.check_out)):'미퇴근',x.check_out?duration(Math.max(0,Math.floor((new Date(x.check_out)-new Date(x.check_in))/60000))):'—']));
// 서버는 지난달부터의 기록만 함께 보낸다. 더 오래된 달을 고르면 그 달을 따로 읽는다.
const attendanceShort=()=>hrMonth<dayAdd(koreaToday().slice(0,7)+'-01',-1).slice(0,7);
async function attendanceLoad(){
 const month=hrMonth,forOrg=org,box=main.querySelector('[data-attendance]');if(!box)return;
 try{const r=await api({action:'attendance_month',month});if(box.isConnected&&org===forOrg)box.innerHTML=attendanceTable(r.rows)}
 catch(e){if(box.isConnected)box.innerHTML='<p class="notice">'+esc(e.message)+'</p>'}
}
// rec: 오늘 기록, open: 퇴근을 기다리는 기록, stale: 어제 출근해 16시간이 지나 잊었을 수 있는지, missed: 퇴근을 잊은 지난 기록
// 밤샘 근무는 다음 날 끝나므로 어제 기록까지만 퇴근을 묻는다. 그보다 오래됐거나 정정을 올린 기록은 잊은 것으로 본다.
function clockState(){
 const today=koreaToday(),att=(data.modules.attendance||[]).filter(x=>x.user_id===data.user.id),rec=att.find(x=>x.work_date===today);
 const fixing=x=>(data.modules.hrAdvanced?.corrections||[]).some(c=>c.user_id===x.user_id&&c.work_date===x.work_date&&(c.status==='pending'||c.status==='approved'&&!c.applied_at));
 const open=rec?rec.check_out?null:rec:att.find(x=>!x.check_out&&x.work_date>=dayAdd(today,-1)&&!fixing(x))||null,missed=att.filter(x=>!x.check_out&&x!==rec&&x!==open);
 const hours=open?(Date.now()-Date.parse(open.check_in))/36e5:0;
 return {rec,open,stale:!!open&&open!==rec&&hours>=16,late:hours>=(orgSettingsNow().shiftWorkers?.includes(data.user.id)?26:16),missed,unfixed:missed.filter(x=>!fixing(x))};
}
function clockButtons(){
 const {rec,open,stale,late,missed}=clockState(),on=orgModuleOn('hr'),start=(label,cl='primary')=>on?'<button type="button" class="'+cl+'" data-clock="attendance_in"'+(stale||missed.length?' data-leave-open':'')+'>'+label+'</button>':'';
 if(stale)return start('오늘 출근하기',late?'primary':'')+btn(dayLabel(open.work_date)+' 근무 퇴근하기','clock','attendance_out',late?'':'primary');
 return open?btn('퇴근하기','clock','attendance_out','primary'):rec?'':start('출근하기');
}
function clockTodos(){
 const out=orgModuleOn('hr')?clockState().unfixed.map(x=>['퇴근 누락',dayLabel(x.work_date)+' 퇴근 시각이 비어 있습니다','실제로 퇴근한 시각을 적어 정정을 신청해 주세요',btn('정정 신청','fix-out',x.work_date)]):[];
 if(data.role==='admin')for(const c of (data.modules.hrAdvanced?.corrections||[]).filter(c=>c.status==='approved'&&!c.applied_at))out.push(['근태 정정',name(c.user_id)+'님의 '+dayLabel(c.work_date)+' 정정','결재가 끝났습니다. 반영해야 출퇴근 기록이 바뀝니다',btn('반영','hrapply',c.doc_id)]);
 return out;
}
function fixClockOut(day){
 const x=data.modules.attendance.find(a=>a.user_id===data.user.id&&a.work_date===day);if(!x)return;
 hrMonth=day.slice(0,7);show('hr');const f=main.querySelector('form[data-action="hr_correction"]');if(!f)return;
 f.elements.workDate.value=day;f.elements.start.value=new Date(Date.parse(x.check_in)+324e5).toISOString().slice(11,16);f.elements.end.value=workDefaults().end;
 const box=f.closest('details');if(box)box.open=true;f.scrollIntoView?.({block:'start'});f.elements.end.focus({preventScroll:true});
}
let leaveSpanTurn=0;
async function leaveSpan(f){
 const e=f.elements,note=f.querySelector('[data-leave-days]'),many=!!e.endDate.value&&e.endDate.value!==e.workDate.value,turn=++leaveSpanTurn,part=many?'full':leavePart(f);
 for(const b of f.querySelectorAll('[data-leave-part]'))b.setAttribute('aria-pressed',String(b.dataset.leavePart===part));
 for(const k of ['start','end','breakMinutes']){e[k].disabled=many;e[k].closest('label').hidden=part!=='custom'}
 e.endDate.min=e.workDate.value;note.textContent=many?'':part!=='custom'?leaveWhen(leaveTimes(part)):leaveShift()?leaveShiftNote:'';if(!many||!e.workDate.value)return;
 try{const r=await api({action:'leave_days',workDate:e.workDate.value,endDate:e.endDate.value,...(e.leaveType?.value?{leaveType:e.leaveType.value}:{})});if(turn===leaveSpanTurn)note.textContent='쉬는 날을 빼고 근무일 '+r.days.length+'일, '+duration(r.minutes)+'을 씁니다: '+r.days.map(dayLabel).join(', ')+(r.guessed?'. 근무표가 없는 달은 기관 근무일로 셌습니다.':'')}
 catch(x){if(turn===leaveSpanTurn)note.textContent=x.message}
}
// 끝 시각을 잘못 적어 다음 날까지 이어지는 신청을 막는다.
function oddShift(b){
 if(b.action!=='hr_submit'||b.type==='leave'||!b.start||!b.end)return false;
 const span=(clockMinutes(b.end)-clockMinutes(b.start)+1440)%1440;return span>720&&!confirm((b.end<b.start?'다음 날 ':'')+b.end+'까지 '+duration(span)+' 동안 일한 것이 맞나요?');
}
function moduleSubmit(b,f){
 if(['expense_submit','hr_submit'].includes(b.action)){b.approvers=approversOf(b)}
 if(b.leaveType==='')delete b.leaveType;
 if(b.action==='hr_submit'&&(!b.endDate||b.endDate===b.workDate))delete b.endDate;
 if(b.action==='budget_change'){b.version=data.modules.budgets.find(x=>x.id===b.lineId)?.version}
 if(['metric_create','metric_save'].includes(b.action)){b.plan=Array.from({length:12},(_,i)=>b['p'+i]);if(b.action==='metric_save')b.actual=Array.from({length:12},(_,i)=>b['a'+i])}
 return b;
}
function csvDownload(type){
 let rows;const {p,b,m,e}=scopeERP();
 if(type==='hr'){rows=[['일자','직원','유형','분','상태'],...data.modules.hr.filter(x=>x.work_date.startsWith(hrMonth)).map(x=>[x.work_date,name(x.user_id),({overtime:'초과근무 신청',report:'초과근무 결과보고',leave:'휴가 신청'})[x.type]+(x.leave_name?' · '+x.leave_name:''),x.minutes,x.cancel_status==='approved'?'취소됨':statuses[x.status]])]}
 else if(type==='performance')rows=[['사업','지표','단위','구분',...Array.from({length:12},(_,i)=>(i+1)+'월')],...m.flatMap(x=>[[pName(x.project_id),x.name,x.unit,'목표',...x.plan],[pName(x.project_id),x.name,x.unit,'실적',...x.actual]])];
 else rows=[['사업','과목','재원','본예산','현액','예약','집행','가용'],...b.map(x=>[pName(x.project_id),x.account,x.fund,x.original,x.current,x.reserved,x.spent,x.current-x.reserved-x.spent])];
 const safe=v=>{let s=String(v??'');if(typeof v==='string'&&/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
 const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(safe).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='복지온_'+type+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
document.addEventListener('paste',e=>{if(!e.target.matches('.month-value'))return;const t=e.clipboardData.getData('text').trim();if(!t.includes('\t')&&!t.includes('\n'))return;const vals=t.split(/[\t\r\n]+/).map(x=>x.trim().replaceAll(',',''));if(vals.some(x=>!/^\d+$/.test(x)||Number(x)>1000000000))return;const row=[...e.target.closest('tr').querySelectorAll('input')],i=row.indexOf(e.target);if(vals.length>row.length-i)return;e.preventDefault();vals.forEach((x,j)=>row[i+j].value=x)});
// 근로기준법 제54조의 최소 휴게(4시간 30분, 8시간 1시간)를 제안만 한다. 직접 고친 값은 덮어쓰지 않는다.
function suggestBreak(f){const b=f.elements.breakMinutes,at=x=>{const [h,m]=x.split(':');return h*60+ +m};if(!b||b.dataset.edited||!f.elements.start.value||!f.elements.end.value)return;let total=at(f.elements.end.value)-at(f.elements.start.value);if(total<=0)total+=1440;b.value=total>=540?60:total>=270?30:0}
document.addEventListener('change',e=>{
 const f=e.target.dataset.filter;if(f){if(f==='year'){fiscalYear=+e.target.value;projectFilter=''}else if(f==='project')projectFilter=e.target.value;else if(f==='hrmonth')hrMonth=e.target.value;render()}
 if(e.target.name==='parentId'){const p=data.modules.hr.find(x=>x.id===e.target.value);if(p){const f=e.target.form;f.workDate.value=p.work_date;f.start.value=p.start.slice(-5);f.end.value=p.end.slice(-5);f.breakMinutes.value=p.break_minutes}}
 if(['start','end'].includes(e.target.name)&&e.target.form?.dataset.action==='hr_submit')suggestBreak(e.target.form);
 if(['workDate','endDate'].includes(e.target.name)&&e.target.form?.elements.endDate&&e.target.form.dataset.action==='hr_submit')void leaveSpan(e.target.form);
 if(e.target.name==='breakMinutes')e.target.dataset.edited='1';
});
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;if(d.export)csvDownload(d.export);if(d.hrtype&&orgMayLeave()){hrType=d.hrtype;render()}if(d.leavePart){fillLeave(b.form,d.leavePart);if(b.form.elements.endDate){b.form.elements.endDate.value='';void leaveSpan(b.form)}}if(d.clock)action({action:d.clock,...('leaveOpen'in d?{leaveOpen:true}:{})});if(d.fixOut)fixClockOut(d.fixOut);});
