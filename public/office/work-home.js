/* Role-aware work home and direct navigation to the next linked task. */
function eligibleResultRequests(){const hr=data.modules.hr||[];return hr.filter(x=>x.user_id===data.user.id&&x.type==='overtime'&&x.status==='approved'&&!hr.some(r=>r.parent_id===x.id&&['pending','approved'].includes(r.status)))}
function readyExpenseRequests(){const m=data.modules,active=new Set((m.accounting||[]).filter(r=>['pending','approved'].includes(r.status)).map(r=>r.expense_id));return (m.expenses||[]).filter(x=>x.status==='approved'&&!x.paid_at&&!active.has(x.id))}
/* 처리할 일을 종류와 관계없이 한 목록으로 모은다. 버튼은 바로 다음 단계로 이동한다. */
function homeTodos(){
 const me=data.user.id,out=[];
 for(const d of data.documents||[])if(d.status==='pending'&&d.approvers[d.step]===me)out.push(['결재',d.title,esc(d.kind)+' · '+esc(name(d.author_id))+' · '+date(d.created_at),btn('열어서 결재','doc',d.id,'primary')]);
 for(const r of eligibleResultRequests())out.push(['초과근무 보고',r.work_date+' '+duration(r.minutes),'승인된 초과근무의 실제 근무시간을 적어 주세요',btn('결과 쓰기','flow-hr',r.id)]);
 if(['admin','finance'].includes(data.role))for(const r of readyExpenseRequests())out.push(['지출 결의',r.title,esc(bName(r.line_id))+' · '+fmt(r.amount)+'원',btn('결의서 쓰기','flow-expense',r.id)]);
 const unread=data.documentCounts?.shared_unread||0;
 if(unread)out.push(['공람','읽지 않은 참조·공람 문서 '+unread+'건','열어 보면 확인한 시각이 남습니다',btn('목록 보기','doc-scope','shared')]);
 for(const w of data.metricLinks?.waiting||[])out.push(['실적 반영',w.title,'승인됐지만 사업 실적에 아직 더해지지 않은 값 '+w.count+'건',btn('열어서 반영','doc',w.doc_id)]);
 for(const d of (data.drafts||[]).slice(0,3))out.push(['쓰던 문서',d.title||'제목 없음',date(d.updated_at)+' 저장',btn('이어 쓰기','edit-draft',d.id)]);
 return out;
}
function homeProgress(docs){
 return docs.length?'<ul class="list">'+docs.slice(0,6).map(d=>{const n=d.approvers.length,now=d.approvers[d.step];return '<li><button class="doc" data-doc="'+esc(d.id)+'"><strong>'+esc(d.title)+'</strong><span class="progress" aria-hidden="true">'+d.approvers.map((_,i)=>'<i class="'+(i<d.step?'on':i===d.step?'now':'')+'"></i>').join('')+'</span><span class="muted">'+n+'단계 중 '+(d.step+1)+'단계 · '+esc(name(now))+'님이 볼 차례</span></button></li>'}).join('')+'</ul>':'<p class="empty">결재 중인 내 문서가 없습니다.</p>';
}
function setupChecklist(){
 const admin=data.role==='admin',finance=admin||data.role==='finance',manager=admin||data.role==='manager';
 const modules=data.modules,settings=data.adminSettings||{},year=new Date(Date.now()+32400000).getUTCFullYear(),projects=modules.projects.filter(p=>p.year===year),ids=new Set(projects.map(p=>p.id));
 const approvers=data.members.filter(m=>m.user_id!==data.user.id&&canApprove(m)),invited=(data.invitations||[]).length,hasBudget=modules.budgets.some(b=>ids.has(b.project_id));
 if(approvers.length&&(!admin||projects.length&&hasBudget)&&data.documents.length)return '';
 const step=(done,title,html)=>'<li class="'+(done?'done':'')+'"><h3>'+title+(done?'<span class="sr-only"> 완료</span>':'')+'</h3>'+(done?'':html)+'</li>';
 const projectForm=form('project_create','<div class="form-grid"><label>회계연도<input name="year" type="number" min="2000" max="2100" value="'+year+'" required></label>'+field('사업 코드','code','maxlength="40" placeholder="예: S01"')+field('사업명','name','maxlength="100" placeholder="예: 경로식당"')+'<label>사업 담당자<select name="owner" required>'+data.members.filter(m=>m.role!=='retired').map(m=>'<option value="'+esc(m.user_id)+'" '+(m.user_id===data.user.id?'selected':'')+'>'+esc(m.name)+'</option>').join('')+'</select></label></div>','첫 사업 등록');
 const budgetForm=form('budget_create','<div class="form-grid"><label>사업<select name="projectId" required>'+projects.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.code+' '+p.name)+'</option>').join('')+'</select></label>'+field('예산 과목','account','maxlength="100" placeholder="예: 사업비 / 급식비"')+field('재원','fund','maxlength="80" placeholder="예: 보조금"')+field('본예산 (원)','amount','type="number" min="0" max="1000000000000" placeholder="예: 10000000"')+'</div>','첫 예산 등록');
 const steps=[];
 if(admin)steps.push(step(approvers.length>0,'결재할 직원 초대',(invited?'<p>'+invited+'명이 아직 초대를 수락하지 않았습니다. 같은 이메일로 로그인하면 참여할 수 있습니다.</p>':'<p>문서를 올리려면 나 말고 결재할 사람이 한 명 이상 필요합니다. 직원 명단 엑셀이 있으면 한꺼번에 초대할 수 있습니다.</p>')+'<div class="actions"><button type="button" data-tab="members">직원 초대</button><button type="button" data-migration-staff>명단으로 초대</button></div>'));
 else steps.push(step(approvers.length>0,'결재할 직원 확인','<p>기관에 결재 권한이 있는 직원이 아직 없습니다. 기관 관리자에게 등록을 요청하세요.</p>'));
 if(admin)steps.push(step(projects.length>0&&hasBudget,year+'년 사업과 예산 넣기',
  '<p>'+(projects.length?'사업 '+projects.length+'개를 등록했습니다. 예산 과목과 금액을 넣으면 지출 품의를 올릴 수 있습니다.':'쓰던 엑셀 파일이 있으면 그대로 올리세요. 없으면 사업 하나만 먼저 적어도 됩니다.')+'</p><div class="actions"><button type="button" class="primary" data-tab="backup">엑셀에서 가져오기</button></div>'+'<details class="work-details"><summary>'+(projects.length?'예산 직접 입력':'사업 하나 직접 입력')+'</summary>'+(projects.length?budgetForm:projectForm)+'</details>'));
 else if((manager||finance)&&!projects.length)steps.push(step(false,year+'년 첫 사업 등록',projectForm));
 else if(finance&&!hasBudget)steps.push(step(false,'예산 넣기','<div class="actions"><button type="button" data-migration-open="budgets">엑셀에서 가져오기</button></div>'+budgetForm));
 steps.push(step(data.documents.length>0,'첫 문서 올려 보기',approvers.length?'<p>결재자 '+approvers.length+'명이 있어 지금 올릴 수 있습니다.</p><div class="actions"><button class="primary" data-tab="write">문서 쓰기</button></div>':'<p>결재자가 없어도 작성과 임시저장은 됩니다.</p><div class="actions"><button type="button" data-tab="write">미리 써 두기</button><a class="button" href="/demo/index.html">체험판에서 결재 연습</a></div>'));
 return '<section class="panel start-guide"><h2>'+esc(data.organization.name)+' 준비하기</h2><p class="muted">순서대로 하지 않아도 됩니다. 끝난 항목은 자동으로 표시됩니다.</p><ol class="start-steps">'+steps.join('')+'</ol></section>';
}
function renderWorkHome(box){
 const me=data.user.id,now=new Date(Date.now()+9*3600000),today=now.toISOString().slice(0,10);
 const mine=(data.documents||[]).filter(d=>d.author_id===me&&d.status==='pending'),todos=homeTodos();
 const attend=(data.modules.attendance||[]).filter(x=>x.user_id===me),open=attend.find(x=>!x.check_out),rec=attend.find(x=>x.work_date===today);
 const time=x=>x?new Date(x).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Seoul'}):'--:--';
 const day=(now.getUTCMonth()+1)+'월 '+now.getUTCDate()+'일 '+'일월화수목금토'[now.getUTCDay()]+'요일';
 const stale=open&&open.work_date!==today;
 const waiting=data.documentCounts?.pending??0,shown=todos.filter(t=>t[0]==='결재').length;
 box.innerHTML='<div class="home-top"><div><h1>'+day+'</h1><p>'+(todos.length?'처리할 일이 '+(todos.length-shown+Math.max(shown,waiting))+'건 있습니다.':'지금 처리할 일이 없습니다.')+'</p></div>'+
 '<div class="clock"><dl><div><dt>출근</dt><dd>'+time(rec?.check_in)+'</dd></div><div><dt>퇴근</dt><dd>'+time(rec?.check_out)+'</dd></div></dl>'+(open?btn('퇴근하기','clock','attendance_out','primary'):rec?'':btn('출근하기','clock','attendance_in','primary'))+'</div></div>'+
 (stale?'<p class="notice">'+esc(open.work_date)+'에 퇴근 기록이 빠졌습니다. 지금 퇴근을 누르면 현재 시각으로 기록되니, 누른 뒤 근태 화면에서 정정을 신청하세요.</p>':'')+
 setupChecklist()+
 '<div class="home-columns"><section class="panel"><div class="row"><h2>처리할 일</h2>'+(waiting>shown?'<button data-doc-scope="pending">결재 대기 전체 보기</button>':'')+'</div>'+
 (todos.length?'<ul class="list todo">'+todos.slice(0,12).map(([kind,title,meta,button])=>'<li><span class="todo-kind">'+kind+'</span><div><strong>'+esc(title)+'</strong><span class="muted">'+meta+'</span></div>'+button+'</li>').join('')+'</ul>':'<p class="empty">결재할 문서와 미뤄 둔 보고가 모두 끝났습니다.</p>')+'</section>'+
 '<div><section class="panel"><div class="row"><h2>내가 올린 문서</h2><button data-doc-scope="mine" class="doc-link">모두 보기</button></div>'+homeProgress(mine)+'</section>'+
 '<section class="panel"><h2>자주 하는 일</h2><div class="home-shortcuts"><button data-setup-target="budget" data-setup-form="expense_submit">지출 품의 올리기</button><button data-setup-target="hr" data-setup-form="hr_submit">초과근무·휴가 신청</button><button data-tab="performance">이번 달 실적 넣기</button></div></section></div></div>';
}
function flowClick(b){const d=b.dataset;
 if(d.setupTarget){if(!leaveComposer())return true;if(tab==='home'){fiscalYear=new Date(Date.now()+32400000).getUTCFullYear();projectFilter=''}show(d.setupTarget);const f=main.querySelector('form[data-action="'+d.setupForm+'"]');if(f){const detail=f.closest('details');if(detail)detail.open=true;f.scrollIntoView?.({block:'start'});f.querySelector('input,select')?.focus()}return true}
 if(d.docScope){if(!leaveComposer())return true;resetComposer();docScope=d.docScope;docQuery='';docStatus='';tab='docs';selected='';serverDocList=null;detailDoc=null;render();void searchDocs();return true}
 if(d.flowExpense){if(!['admin','finance'].includes(data.role)||!leaveComposer())return true;const e=readyExpenseRequests().find(x=>x.id===d.flowExpense);if(!e){say('결의 대기 상태를 다시 확인해 주세요.');return true}const line=data.modules.budgets.find(x=>x.id===e.line_id),project=data.modules.projects.find(x=>x.id===line?.project_id);if(!project)return true;fiscalYear=project.year;projectFilter=project.id;show('accounting');const f=main.querySelector('form[data-action="expense_resolve"]');if(f){f.closest('details').open=true;f.elements.expenseId.value=e.id;f.elements.party.focus()}return true}
 if(d.flowHr){if(!leaveComposer())return true;const r=eligibleResultRequests().find(x=>x.id===d.flowHr);if(!r){say('이미 처리되었거나 본인의 신청이 아닙니다.');return true}hrType='report';hrMonth=r.work_date.slice(0,7);show('hr');const f=main.querySelector('form[data-action="hr_submit"]');if(f?.elements.parentId){f.elements.parentId.value=r.id;f.elements.parentId.dispatchEvent(new Event('change',{bubbles:true}));f.elements.reason.focus()}return true}
 return false
}
