/* Role-aware work home and direct navigation to the next linked task. */
function eligibleResultRequests(){const hr=data.modules.hr||[];return hr.filter(x=>x.user_id===data.user.id&&x.type==='overtime'&&x.status==='approved'&&Date.parse(x.end+'+09:00')<=Date.now()&&!hr.some(r=>r.parent_id===x.id&&['pending','approved'].includes(r.status)))}
const unpaidResolutions=()=>(data.modules.accounting||[]).filter(x=>x.status==='approved'&&!x.posted_at);
function readyExpenseRequests(){const m=data.modules,active=new Set((m.accounting||[]).filter(r=>['pending','approved'].includes(r.status)).map(r=>r.expense_id));return (m.expenses||[]).filter(x=>x.status==='approved'&&!x.paid_at&&!active.has(x.id))}
/* 처리할 일을 종류와 관계없이 한 목록으로 모은다. 버튼은 바로 다음 단계로 이동한다. */
function homeTodos(){
 const out=[];
 for(const d of data.documents||[])if(canDecide(d))out.push([isActing(d)?'대결':isOwnFinal(d,d.step)?'전결':'결재',d.title,esc(d.kind)+' · '+esc(name(d.author_id))+(isActing(d)?' · '+esc(name(d.approvers[d.step]))+'님 대신':' · '+date(d.created_at)),btn('열어서 결재','doc',d.id,'primary')]);
 for(const d of rejectedMine())out.push(['반려',d.title,'까닭을 보고 고쳐서 다시 올려 주세요',btn('열어 보기','doc',d.id,'primary')]);
 for(const r of eligibleResultRequests())out.push(['초과근무 보고',r.work_date+' '+duration(r.minutes),'승인된 초과근무의 실제 근무시간을 적어 주세요',btn('결과 쓰기','flow-hr',r.id)]);
 if(['admin','finance'].includes(data.role))for(const r of readyExpenseRequests())out.push(['지출 결의',r.title,esc(bName(r.line_id))+' · '+fmt(r.amount)+'원',btn('결의서 쓰기','flow-expense',r.id)]);
 if(['admin','finance'].includes(data.role)&&orgModuleOn('accounting'))for(const x of unpaidResolutions())out.push([x.expense_id?'지급':'수납',x.party,'결의가 승인됐습니다. '+fmt(x.amount)+'원을 '+(x.expense_id?'보낸 뒤 지급':'받은 뒤 수납')+' 확인을 눌러 주세요',btn('회계 열기','tab','accounting')]);
 const unread=data.documentCounts?.shared_unread||0;
 if(unread)out.push(['공람','읽지 않은 참조·공람 문서 '+unread+'건','열어 보면 확인한 시각이 남습니다',btn('목록 보기','doc-scope','shared')]);
 for(const w of data.metricLinks?.waiting||[])out.push(['실적 반영',w.title,'승인됐지만 사업 실적에 아직 더해지지 않은 값 '+w.count+'건',btn('열어서 반영','doc',w.doc_id)]);
 for(const d of (data.drafts||[]).slice(0,3))out.push(['쓰던 문서',d.title||'제목 없음',date(d.updated_at)+' 저장',btn('이어 쓰기','edit-draft',d.id)]);
 return [...out,...letterTodos(),...clockTodos(),...leaveNoticeTodos(),...payTodos(),...holidayTodos(),...hrTodos(),...serverBackupTodos()];
}
const rejectedMine=()=>{const week=new Date(Date.now()-7*86400000).toISOString();return (data.documents||[]).filter(d=>d.author_id===data.user.id&&d.status==='rejected'&&d.updated_at>week&&!resubmitted(d))};
function homeProgress(docs){
 return docs.length?'<ul class="list">'+docs.slice(0,6).map(d=>{if(d.status==='approved')return '<li><button class="doc" data-doc="'+esc(d.id)+'"><div class="row"><strong>'+esc(d.title)+'</strong><span class="status approved">결재 완료</span></div><div class="muted">'+dayLabel(sheetIso(d.updated_at))+'에 끝났습니다</div></button></li>';const n=d.approvers.length,now=d.approvers[d.step];return '<li><button class="doc" data-doc="'+esc(d.id)+'"><strong>'+esc(d.title)+'</strong><span class="progress" aria-hidden="true">'+d.approvers.map((_,i)=>'<i class="'+(i<d.step?'on':i===d.step?'now':'')+'"></i>').join('')+'</span><span class="muted">'+n+'단계 중 '+(d.step+1)+'단계 · '+esc(name(now))+'님이 볼 차례</span></button></li>'}).join('')+'</ul>':'<p class="empty">최근에 올린 문서가 없습니다.</p>';
}
function homeProjectForm(){const year=homeYear();return form('project_create','<div class="form-grid"><label>회계연도<input name="year" type="number" min="2000" max="2100" value="'+year+'" required></label>'+field('사업 코드','code','maxlength="40" placeholder="예: S01"')+field('사업명','name','maxlength="100" placeholder="예: 경로식당"')+'<label>사업 담당자<select name="owner" required>'+data.members.filter(m=>m.role!=='retired').map(m=>'<option value="'+esc(m.user_id)+'" '+(m.user_id===data.user.id?'selected':'')+'>'+esc(m.name)+'</option>').join('')+'</select></label></div>','첫 사업 등록')}
function homeBudgetForm(){const year=homeYear(),projects=data.modules.projects.filter(p=>p.year===year);return form('budget_create','<div class="form-grid"><label>사업<select name="projectId" required>'+projects.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.code+' '+p.name)+'</option>').join('')+'</select></label>'+field('예산 과목','account','maxlength="100" placeholder="예: 사업비 / 급식비"')+field('재원','fund','maxlength="80" placeholder="예: 보조금"')+field('본예산 (원)','amount','type="number" min="0" max="1000000000000" placeholder="예: 10000000"')+'</div>','첫 예산 등록')}
const homeYear=()=>new Date(Date.now()+32400000).getUTCFullYear();
function homeShortcuts(){
 const items=[orgModuleOn('budget')&&'<button data-setup-target="budget" data-setup-form="expense_submit">지출 품의 올리기</button>',orgModuleOn('hr')&&'<button data-help-hr="leave">휴가 신청</button>',orgModuleOn('hr')&&'<button data-help-hr="overtime">초과근무 신청</button>',orgModuleOn('performance')&&'<button data-tab="performance">이번 달 실적 넣기</button>','<button data-tab="help">어떻게 하는지 모르겠어요</button>'].filter(Boolean);
 return '<section class="panel"><h2>자주 하는 일</h2><div class="home-shortcuts">'+items.join('')+'</div></section>';
}
function renderWorkHome(box){
 const me=data.user.id,now=new Date(Date.now()+9*3600000),today=now.toISOString().slice(0,10);
 const week=new Date(Date.now()-7*86400000).toISOString(),mine=(data.documents||[]).filter(d=>d.author_id===me&&(d.status==='pending'||d.status==='approved'&&d.updated_at>week)).sort((a,b)=>(b.status==='pending')-(a.status==='pending')||(a.updated_at<b.updated_at?1:-1)),todos=homeTodos();
 const {rec,open,stale}=clockState();
 const time=x=>x?new Date(x).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Seoul'}):'--:--';
 const day=(now.getUTCMonth()+1)+'월 '+now.getUTCDate()+'일 '+'일월화수목금토'[now.getUTCDay()]+'요일';
 const waiting=data.documentCounts?.pending??0,shown=todos.filter(t=>['결재','전결','대결'].includes(t[0])).length;
 box.innerHTML='<div class="home-top"><div><h1>'+day+'</h1><p>'+(todos.length?'처리할 일이 '+(todos.length-shown+Math.max(shown,waiting))+'건 있습니다.':'지금 처리할 일이 없습니다.')+'</p></div>'+
 (!orgModuleOn('hr')&&!open?'':'<div class="clock"><dl><div><dt>출근</dt><dd>'+time(rec?.check_in)+'</dd></div><div><dt>퇴근</dt><dd>'+time(rec?.check_out)+'</dd></div></dl>'+clockButtons()+'</div>')+'</div>'+
 (stale?'<p class="notice">'+dayLabel(open.work_date)+'에 출근한 뒤 퇴근 기록이 없습니다. 누르는 것을 잊었으면 <strong>오늘 출근하기</strong>를 누르세요. 그날 퇴근 시각은 정정 신청으로 고칩니다. 밤샘 근무가 이제 끝났으면 <strong>'+dayLabel(open.work_date)+' 근무 퇴근하기</strong>를 누르세요.</p>':'')+
 delegationNotices()+homeAnnouncements()+startGuide()+
 '<div class="home-columns"><section class="panel"><div class="row"><h2>처리할 일</h2>'+(waiting>shown?'<button data-doc-scope="pending">결재 대기 전체 보기</button>':'')+'</div>'+
 (todos.length?'<ul class="list todo">'+todos.slice(0,12).map(([kind,title,meta,button])=>'<li><span class="todo-kind">'+kind+'</span><div><strong>'+esc(title)+'</strong><span class="muted">'+meta+'</span></div>'+button+'</li>').join('')+'</ul>':'<p class="empty">결재할 문서와 미뤄 둔 보고가 모두 끝났습니다.</p>')+'</section>'+
 '<div><section class="panel"><div class="row"><h2>내가 올린 문서</h2><button data-doc-scope="mine" class="doc-link">모두 보기</button></div>'+homeProgress(mine)+'</section>'+homeShortcuts()+newsSetting()+'</div></div>'+startGuideFooter();
}
function flowClick(b){const d=b.dataset;
 if(d.setupTarget){if(!leaveComposer())return true;if(tab==='home'||tab==='help'){fiscalYear=new Date(Date.now()+32400000).getUTCFullYear();projectFilter=''}show(d.setupTarget);const f=main.querySelector('form[data-action="'+d.setupForm+'"]');if(f){const detail=f.closest('details');if(detail)detail.open=true;f.scrollIntoView?.({block:'start'});f.querySelector('input,select')?.focus()}return true}
 if(d.docScope){if(!leaveComposer())return true;resetComposer();docScope=d.docScope;docQuery='';docStatus='';tab='docs';selected='';serverDocList=null;detailDoc=null;render();void searchDocs();return true}
 if(d.flowExpense){if(!['admin','finance'].includes(data.role)||!leaveComposer())return true;const e=readyExpenseRequests().find(x=>x.id===d.flowExpense);if(!e){say('결의 대기 상태를 다시 확인해 주세요.');return true}const line=data.modules.budgets.find(x=>x.id===e.line_id),project=data.modules.projects.find(x=>x.id===line?.project_id);if(!project)return true;fiscalYear=project.year;projectFilter=project.id;show('accounting');const f=main.querySelector('form[data-action="expense_resolve"]');if(f){f.closest('details').open=true;f.elements.expenseId.value=e.id;f.elements.party.focus()}return true}
 if(d.flowHr){if(!leaveComposer())return true;const r=eligibleResultRequests().find(x=>x.id===d.flowHr);if(!r){say('이미 처리되었거나 본인의 신청이 아닙니다.');return true}hrType='report';hrMonth=r.work_date.slice(0,7);show('hr');const f=main.querySelector('form[data-action="hr_submit"]');if(f?.elements.parentId){f.elements.parentId.value=r.id;f.elements.parentId.dispatchEvent(new Event('change',{bubbles:true}));f.elements.reason.focus()}return true}
 return false
}
