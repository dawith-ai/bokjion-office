const main=document.getElementById('main'),notice=document.getElementById('notice');
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roles={admin:'기관 관리자',manager:'결재 관리자',finance:'회계 담당',staff:'일반 직원',retired:'퇴직'},statuses={pending:'결재 진행',approved:'결재 완료',rejected:'반려',withdrawn:'회수'},statusText=d=>d.kind==='공문 접수'&&{approved:'접수 완료',withdrawn:'접수 취소'}[d.status]||statuses[d.status];
const kinds=['일반 기안','업무 협조','사업 계획서','사업 결과보고','업무일지','회의록','공문'];
let chooseOrg=false,org='',data,tab='docs',selected='',chain=[''],busy=false,docQuery='',docStatus='',docScope='all';
let serverDocList=null, detailDoc=null;
const lookupDoc=id=>(detailDoc?.id===id?detailDoc:null)||serverDocList?.rows.find(x=>x.id===id)||data.documents.find(x=>x.id===id);
async function searchDocs(page=1){
 const scope=docScope,query=docNoQuery(docQuery),status=docStatus,activeOrg=org;
 if(scope==='drafts'){serverDocList=null;render();return}
 busy=true;
 try{const response=await api({action:'document_search',scope,query,status,page});
 if(org===activeOrg&&tab==='docs'&&docScope===scope){serverDocList=response;render();if(query||status)say(response.rows.length?'조건에 맞는 문서를 찾았습니다.':'조건에 맞는 문서가 없습니다.')}
 }catch(e){say(e.message)}finally{busy=false}
}
async function openDocument(id,quiet=false){
 if(!quiet&&!leaveComposer())return;const activeOrg=org;
 busy=true;
 try{const r=await api({action:'document_detail',id});if(org===activeOrg){detailDoc=r.document;tab='docs';selected=id;render();window.scrollTo?.(0,0)}}
 catch(e){say(e.message)}finally{busy=false}
}
let noticeTimer;const say=x=>{notice.textContent=x;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{if(notice.textContent===x)notice.textContent=''},10000)};
const api=async(body)=>{const offline=()=>{throw new Error('서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.'+(body?' 쓴 내용은 그대로 있습니다.':''))},r=await fetch('/api/office'+(org?'?org='+encodeURIComponent(org):''),body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}).catch(offline);const d=await r.json().catch(offline);if(!r.ok)throw Object.assign(new Error(d.error||'오류가 발생했습니다.'),{status:r.status});return d};
// 날짜와 시각이 줄 끝에서 갈라지지 않게 줄바꿈 없는 공백을 쓴다.
const date=x=>new Date(x).toLocaleString('ko-KR',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Seoul'}).replace(/\s/g,'\u00a0');
const name=id=>data.members?.find(m=>m.user_id===id)?.name||'직원';
const warn='<p class="notice">시험 운영판입니다. 실제 개인정보나 민감한 문서는 입력하지 마세요.</p>';
const roleOptions=Object.entries(roles).filter(([k])=>k!=='admin'&&k!=='retired').map(([k,v])=>'<option value="'+k+'"'+(k==='staff'?' selected':'')+'>'+v+'</option>').join('');
let manyOrgs=false;
function renderBrand(){
 const brand=document.querySelector?.('.brand');if(!brand?.dataset)return;
 brand.innerHTML=(org&&orgLogoHtml(36)||'<img src="/brand/icon-192.png" alt="" width="36" height="36">')+'<span class="brand-text"><strong>'+esc(org?data.organization.name:'복지온')+'</strong><small>'+(org?'복지온':'by Dawith')+'</small></span><span class="sr-only"> 홈</span>';
}
async function load(){try{data=await api();const again=!org&&!chooseOrg&&(data.organizations?.find(x=>x.id===pageBack?.org)||(data.organizations?.length===1&&!data.invitations?.length?data.organizations[0]:null));if(again){openOrg(again.id);return}
 // 열어 둔 문서는 목록 자료가 아니라 상세 자료로 다시 그린다. 목록에는 공문의 직인이 없다.
 const open=org&&tab==='docs'&&selected?await api({action:'document_detail',id:selected}).then(r=>r.document,()=>null):null;
 if(org&&data.role==='admin')await loadServerBackup();else{serverBackup=null;serverBackupAt=0}
 if(!org)manyOrgs=data.organizations?.length>1;serverDocList=null;detailDoc=open;document.getElementById('logout').hidden=false;inviteLinkSupported().then(ok=>{const link=document.getElementById('password');if(link)link.hidden=!ok});applyOrgTheme();renderBrand();render();if(org&&typeof setInterval==='function')void newsCheck()}catch(e){main.innerHTML='<h1>기관 업무공간</h1><div class="panel"><p>'+esc(e.message)+'</p><div class="actions">'+(e.status===401?'<a class="button primary" href="/signin-with-chatgpt?return_to=/office/index.html" target="_top">로그인</a>':'<button onclick="load()">다시 시도</button>')+'<a class="button" href="/demo/index.html">전체 기능 체험판</a></div></div>'}}
// 큰 금액을 잘못 적지 않게 칸 아래에 쉼표를 넣어 보여 준다.
main.addEventListener('input',e=>{
 const x=e.target;if(x.type!=='number'||!/원[),]/.test(x.closest('label')?.textContent||''))return;
 let hint=x.nextElementSibling;if(!hint?.matches('.won-hint')){hint=document.createElement('small');hint.className='won-hint';hint.setAttribute('aria-hidden','true');x.after(hint)}
 hint.textContent=Math.abs(Number(x.value))>=1000?Number(x.value).toLocaleString('ko-KR')+'원':'';
});
// ---- 브라우저의 뒤로·앞으로 가기와 새로고침. 메뉴와 연 문서를 방문 기록에 남겨 앱 밖으로 나가지 않게 한다. ----
let pageBack=globalThis.history?.state?.bokjion||null;
const pageNow=()=>({org,tab,selected,draft:tab==='write'&&editingDraft?.id||''}),pageKey=x=>x?[x.org,x.tab,x.selected].join('|'):'';
function pageMark(){
 const h=globalThis.history;if(!h?.pushState||!data)return;
 const now=pageNow(),was=h.state?.bokjion;
 if(was&&pageKey(was)!==pageKey(now))h.pushState({bokjion:now},'');else h.replaceState({bokjion:now},'');
}
function pageOpen(to){
 resetComposer();notice.textContent='';boardSaved();serverDocList=null;detailDoc=null;
 if(to.org!==org){org=to.org;chooseOrg=!org;tab=to.tab;selected=to.selected;void load();return}
 tab=to.tab;selected=to.selected;
 const draft=to.draft&&(data.drafts||[]).find(x=>x.id===to.draft);
 if(draft){editingDraft=draft;chain=draft.approvers.length?[...draft.approvers]:[''];chainCoop=[...(draft.cooperators||[])]}
 if(tab==='docs'&&selected){void openDocument(selected,true);return}
 render();window.scrollTo?.(0,0);if(tab==='docs')void searchDocs();
}
window.addEventListener?.('popstate',e=>{
 const to=e.state?.bokjion;if(!to||!data)return;
 // 열어 둔 창은 뒤로 가기로 닫는다. 쓰던 글을 두고 나가지 않겠다고 하면 제자리로 돌린다.
 const dialog=document.querySelector('dialog[open]');
 if(dialog)dialog.close();
 if(dialog||busy||!leaveComposer()||!boardLeave()){globalThis.history.pushState({bokjion:pageNow()},'');return}
 pageOpen(to);
});
// 쓰다 만 칸이 있는 양식을 기억한다. 검색과 파일 검사처럼 저장할 것이 없는 양식, 따로 지키는 문서 쓰기·공지·급여는 뺀다.
const guarded=f=>f?.dataset?.action&&!f.matches('.filterbar,.pay-edit,[data-action^="backup_"],[data-action="migration_preview"],[data-action="preset_file"],[data-action="preset_export"],[data-action="compose_document"],[data-action="announce_save"]');
for(const kind of ['input','change'])main.addEventListener(kind,e=>{const f=e.target.form;if(guarded(f))f.dataset.dirty='1'});
window.addEventListener?.('beforeunload',e=>{if(main.querySelector?.('form[data-dirty]')||tab==='payroll'&&payDirty||tab==='board'&&boardDirty()){e.preventDefault();e.returnValue=''}});
function home(){if(!leaveComposer()||!boardLeave())return;chooseOrg=true;resetComposer();projectFilter='';org='';selected='';tab='docs';load()}
function openOrg(id){
 chooseOrg=false;resetComposer();docQuery='';docStatus='';docScope='all';projectFilter='';org=id;selected='';tab='home';
 // 새로고침하면 보던 화면으로 돌아간다. 쓰던 문서는 임시저장된 것을 연다.
 const back=pageBack;pageBack=null;
 if(back?.org===id&&back.tab){tab=back.tab;selected=back.selected||'';if(back.draft){load().then(()=>{if(tab==='write'&&data?.organization)pageOpen(back)});return}}
 load();
}
function show(t){if(!leaveComposer()||!boardLeave())return;resetComposer();notice.textContent='';bulkNote='';boardSaved();if(t==='docs'){docScope=data.role==='staff'?'mine':'all';docQuery='';docStatus=''}if(t==='write'){const usual=defaultChainFor(data.user.id);if(usual.length)chain=usual}tab=t;selected='';serverDocList=null;detailDoc=null;render();window.scrollTo?.(0,0);if(t==='docs')void searchDocs()}
const trialNote='<p class="trial">시험 운영판입니다. 주민등록번호, 이용자 상담 내용 같은 민감정보는 입력하지 마세요.</p>';
const badge=(n,what='처리할 문서')=>n?'<span class="badge" aria-label="'+what+' '+n+'건">'+(n>99?'99+':n)+'</span>':'';
const navGroups=()=>{const admin=data.role==='admin',finance=admin||data.role==='finance';return [
 ['',[['home','홈'],['docs','결재함'],['letters','공문 대장'],['board','공지'],['calendar','일정']]],
 ['사업·예산',[['erp','사업 현황',orgModuleOn('budget')||orgModuleOn('performance')],['budget','예산·지출',orgModuleOn('budget')],['accounting','회계',finance&&orgModuleOn('accounting')],['performance','사업 실적',orgModuleOn('performance')]]],
 ['인사',[['hr','근태·초과근무',orgModuleOn('hr')],['payroll','급여',data.payroll?.manager&&orgModuleOn('hr')||!!data.payroll?.mine.length],['members','직원']]],
 ...(admin?[['기관 관리',[['settings','기관 설정'],['backup','자료 가져오기·백업'],['audit','활동 기록']]]]:[]),
 ['처음이세요?',[['help','도움말']]]
].map(([title,items])=>[title,items.filter(x=>x[2]!==false)]).filter(([,items])=>items.length)};
function shellNav(waiting){return '<nav class="nav" id="office-nav" aria-label="업무 메뉴"><div class="nav-org"><strong>'+esc(data.organization.name)+'</strong><span>'+esc(memberLabel(data.user.id))+'</span></div><button class="primary" data-tab="write">문서 쓰기</button>'+navGroups().map(([title,items])=>(title?'<div class="nav-group">'+title+'</div>':'')+items.map(([k,v])=>'<button data-tab="'+k+'" aria-current="'+(tab===k)+'"><span>'+v+'</span>'+(k==='docs'?badge(waiting):k==='board'?badge(boardUnread().length,'읽지 않은 공지'):'')+'</button>').join('')).join('')+(manyOrgs?'<div class="nav-foot"><button data-home>다른 기관으로 이동</button></div>':'')+'</nav>'}
const tabIcons={home:'<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',docs:'<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h5"/>',write:'<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M13 7l4 4"/>',hr:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',members:'<circle cx="9" cy="8.5" r="3.5"/><path d="M3 20c0-3.6 2.6-6 6-6s6 2.4 6 6M16 5.5a3.2 3.2 0 0 1 0 6M17.5 14.4c2.2.7 3.5 2.7 3.5 5.6"/>',menu:'<path d="M4 7h16M4 12h16M4 17h16"/>'};
function mobileTabs(waiting){const icon=k=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'+tabIcons[k]+'</svg>';return '<div class="mobile-tabs" role="navigation" aria-label="바로가기">'+[['home','홈'],['docs','결재함'],['write','문서 쓰기'],orgModuleOn('hr')?['hr','근태']:['members','직원']].map(([k,v])=>'<button data-tab="'+k+'" aria-current="'+(tab===k)+'">'+icon(k)+v+(k==='docs'?badge(waiting):'')+'</button>').join('')+'<button data-menu aria-expanded="false" aria-controls="office-nav">'+icon('menu')+'전체</button></div>'}
function toggleMenu(open){const layout=main.querySelector('.layout'),b=main.querySelector('[data-menu]');layout.classList.toggle('menu-open',open);b.setAttribute('aria-expanded',String(layout.classList.contains('menu-open')))}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&main.querySelector('.menu-open')){toggleMenu(false);main.querySelector('[data-menu]').focus()}});
function render(){drawPage();pageMark();if(tab==='docs'&&selected)globalThis.newsRead?.(selected)}
function drawPage(){
 if(!org){main.innerHTML='<h1>'+(data.organizations.length?'기관을 골라 주세요':'반갑습니다, '+esc(data.user.name)+'님')+'</h1><p class="muted account">'+esc(data.user.email)+'</p>'+warn+'<div class="grid"><section class="panel"><h2>내 기관</h2><ul class="list">'+(data.organizations.length?data.organizations.map(o=>'<li class="row"><div><strong>'+esc(o.name)+'</strong><div class="role">'+roles[o.role]+'</div></div><button data-open="'+esc(o.id)+'">업무 시작</button></li>').join(''):'<li class="empty">'+(data.canCreateOrg===false?'아직 참여 중인 기관이 없습니다. 기관 관리자에게 이 이메일로 초대해 달라고 요청하세요.':'아직 참여 중인 기관이 없습니다. 기관을 만들거나, 받은 초대를 수락해 시작하세요.')+'</li>')+'</ul><h3>받은 초대</h3><ul class="list">'+(data.invitations.length?data.invitations.map(i=>'<li class="row"><div>'+esc(i.name)+' · '+roles[i.role]+'</div><button data-join="'+esc(i.org_id)+'">참여</button></li>').join(''):'<li class="muted">받은 초대가 없습니다.</li>')+'</ul></section>'+(data.canCreateOrg===false?'':'<section class="panel"><h2>새 기관 만들기</h2><p>기관 관리자로 시작하고 직원 계정을 초대합니다.</p><form data-action="create_org"><label for="orgname">기관 이름</label><input id="orgname" name="name" maxlength="80" required placeholder="예: 행복종합사회복지관"><div class="actions"><button class="primary">기관 만들기</button></div></form></section>')+'</div>';return}
 const waiting=data.documentCounts?.pending??data.documents.filter(canDecide).length;
 main.innerHTML='<div class="layout">'+shellNav(waiting)+'<div class="workarea"><section id="section"></section>'+(tab==='home'?trialNote:'')+'</div></div>'+mobileTabs(waiting);
 const box=document.getElementById('section');
 if(tab==='home'){renderWorkHome(box);return}
 if(tab==='help'){renderHelp(box);return}
 if(tab==='calendar'){renderCalendar(box);return}
 if(tab==='letters'){renderLetters(box);return}
 if(tab==='board'){renderBoard(box);return}
 if(tab==='payroll'){renderPayroll(box);return}
 if(tab==='accounting'&&['admin','finance'].includes(data.role)){renderAccounting(box);return}
 if(tab==='settings'&&data.role==='admin'){renderOrgSettings(box);return}
 if(tab==='backup'&&data.role==='admin'){renderBackup(box);return}
 if(tab==='backup'&&data.role==='finance'){box.innerHTML=migrationSection(['budgets']);migrationTypeChanged(migForm());return}
 if(['erp','budget','performance','hr'].includes(tab)){renderModule(box);if(tab==='hr')renderHrAdvanced(box);return}
 if(tab==='docs'){
  const d=lookupDoc(selected);
  if(d){box.innerHTML=documentView(d);refreshAttachments(d.id);void shareOpened(d);return}
  const pending=data.documents.filter(canDecide);const filtered=serverDocList?serverDocList.rows:data.documents.filter(d=>(docScope==='pending'?pending.includes(d):docScope==='mine_pending'?d.author_id===data.user.id&&d.status==='pending':docScope==='mine'?d.author_id===data.user.id:docScope==='decided'?(d.history||[]).some(h=>h.actor_id===data.user.id&&/^(결재|대결|전결) (승인|반려)$/.test(h.action)):docScope==='drafts'?false:true)&&(!docStatus||d.status===docStatus)&&(d.title+' '+d.kind+' '+name(d.author_id)+' '+(d.registration_number||'')).toLowerCase().includes(docQuery.toLowerCase()));
  box.innerHTML='<div class="home-top"><div><h1>결재함</h1><p>내가 결재할 문서 '+(data.documentCounts?.pending??pending.length)+'건 · 볼 수 있는 문서 '+(data.documentCounts?.total??data.documents.length)+'건</p></div></div><div class="doc-tabs subtabs">'+[['all','전체 문서'],['pending','결재 대기'],['mine','내 문서'],['mine_pending','내 진행 문서'],...(data.role==='staff'?[]:[['decided','내가 결재한 문서']]),['shared',shareTabLabel()],['drafts','임시저장']].map(([k,v])=>'<button data-doc-scope="'+k+'" aria-pressed="'+(docScope===k)+'">'+v+'</button>').join('')+'</div>'+delegationNotices()+(docScope==='pending'?bulkNote:'')+(docScope==='all'||docScope==='drafts'||docScope==='mine'&&data.drafts?.length?draftList():'')+(docScope==='drafts'?'':'<div class="panel"><h3>문서 목록</h3><form data-action="doc_search" class="filterbar"><label>제목·작성자·문서번호<input name="query" value="'+esc(docQuery)+'" placeholder="문서 검색" maxlength="150"></label><label>결재 상태<select name="status"><option value="">전체</option>'+Object.entries(statuses).map(([k,v])=>'<option value="'+k+'" '+(k===docStatus?'selected':'')+'>'+v+'</option>').join('')+'</select></label><button>조회</button></form><p class="muted">'+(serverDocList?'전체 문서 조회 · '+serverDocList.page+'페이지':'최근 문서')+' · '+filtered.length+'건</p>'+(docScope==='pending'?bulkBar(filtered):'')+'<ul class="list">'+(filtered.length?filtered.map(d=>'<li'+(docScope==='pending'?' class="pick">'+bulkPick(d):'>')+'<button class="doc" data-doc="'+esc(d.id)+'"><div class="row"><strong>'+esc(d.title)+'</strong><span class="status '+d.status+'">'+statusText(d)+'</span></div><div class="muted">'+(d.registration_number?esc(docNo(d.registration_number))+' · ':'')+esc(d.kind)+' · '+esc(name(d.author_id))+' · '+date(d.updated_at)+'</div></button></li>').join(''):'<li class="empty">아직 등록된 문서가 없습니다.</li>')+'</ul>'+(serverDocList?'<div class="actions"><button data-doc-page="'+(serverDocList.page-1)+'" '+(serverDocList.page===1?'disabled':'')+'>이전 50건</button><button data-doc-page="'+(serverDocList.page+1)+'" '+(!serverDocList.hasMore?'disabled':'')+'>다음 50건</button></div>':'')+'</div>')+delegationPanel();
 }else if(tab==='write'){
  renderComposer(box);
 }else if(tab==='members'){
  renderMembers(box);
 }else if(tab==='audit')renderAuditChain(box);
}
function renderMembers(box){
 const admin=data.role==='admin',hasDept=!!data.adminSettings?.departments?.length,deptOf=id=>data.adminSettings?.departments.find(d=>d.id===data.adminSettings?.memberDepartments.find(a=>a.user_id===id)?.department_id)?.name||'부서 없음';
 const active=data.members.filter(m=>m.role!=='retired'),retired=data.members.filter(m=>m.role==='retired');
 box.innerHTML='<div class="home-top"><div><h1>직원</h1><p>함께 일하는 직원 '+active.length+'명</p></div></div>'+
 (admin?'<section class="panel"><h2>직원 초대</h2><p class="muted">이메일을 넣고 초대하면 가입 링크가 복사됩니다. 카카오톡이나 문자에 붙여넣어 보내세요. 직원이 링크에서 이름과 비밀번호를 정하면 바로 쓸 수 있습니다.</p><form data-action="invite"><div class="form-grid"><label>이메일<input name="email" type="email" required placeholder="직원이 쓸 이메일"></label><label>하는 일<select name="role">'+roleOptions+'</select></label></div><div class="actions"><button class="primary">초대하고 링크 복사</button><button type="button" data-migration-staff>엑셀 명단으로 초대</button></div></form>'+
 (data.invitations.length?'<h3 class="gap-top">아직 참여하지 않은 직원</h3><ul class="list">'+data.invitations.map(i=>'<li class="row"><div><strong>'+esc(i.email)+'</strong><div class="muted">'+roles[i.role]+(i.department_name?' · '+esc(i.department_name):'')+'</div></div><div class="actions"><span data-invite-slot="'+esc(i.email)+'"></span><button data-revoke="'+esc(i.email)+'">초대 취소</button></div></li>').join('')+'</ul>':'')+'</section>':'')+
 '<section class="panel"><div class="row"><h2>직원 명단</h2>'+(admin?'<button data-tab="settings" data-org-start="admin">역할·직위·부서 바꾸기</button>':'')+'</div><ul class="list">'+active.map(m=>'<li class="row"><div><strong>'+esc(m.name)+'</strong><div class="muted">'+(hasDept?esc(deptOf(m.user_id))+' · ':'')+esc([memberTitle(m.user_id),roles[m.role]].filter(Boolean).join(' · '))+'</div></div>'+(admin&&m.user_id!==data.user.id?'<div class="actions"><span data-reset-slot="'+esc(m.user_id)+'"></span>'+retireButton(m)+'</div>':'')+'</li>').join('')+'</ul></section>'+certificatePanel()+stampPanel()+
 (admin&&retired.length?'<section class="panel"><h2>퇴직 처리한 직원</h2><p class="muted">로그인해도 기관 자료를 볼 수 없습니다. 작성한 문서와 근태 기록은 그대로 남습니다.</p><ul class="list">'+retired.map(m=>'<li class="row"><strong>'+esc(m.name)+'</strong>'+restoreForm(m)+'</li>').join('')+'</ul></section>':'');
 if(admin)inviteLinkSupported().then(ok=>{if(!ok)return;for(const slot of box.querySelectorAll('[data-invite-slot]'))slot.innerHTML=inviteLinkButton(slot.dataset.inviteSlot);for(const slot of box.querySelectorAll('[data-reset-slot]'))slot.innerHTML=resetLinkButton(slot.dataset.resetSlot)});
}
// 올린 문서가 누구에게 갔는지 알려 준다.
const sentWords=id=>{const x=lookupDoc(id);return x?.status==='pending'?'올렸습니다. '+name(x.approvers[x.step])+'님이 결재할 차례입니다.':'처리되었습니다.'};
async function action(b){if(busy)return;let sent=false;const scrollY=window.scrollY;const opened=[...main.querySelectorAll('details[open]')].map(x=>x.dataset.metric||x.querySelector('summary')?.textContent);const scrolled=[...main.querySelectorAll('.table-scroll')].map(x=>x.scrollLeft);busy=true;const current=main.querySelectorAll('button');current.forEach(x=>x.disabled=true);say('처리 중입니다.');try{const d=await api(b);if(b.action==='expense_submit')rewriteDone(d.id,'expense');if(b.action==='letter_receive')rewriteDone(d.id,'letter');if(b.action==='hr_submit')rewriteDone(d.id,b.type);if(b.action==='create_org'){org=d.id;tab='home'}if(b.action==='join'){chooseOrg=false;tab='home'}if(b.action==='project_create'){fiscalYear=Number(b.year);projectFilter=''}if(b.action==='year_copy'){fiscalYear=d.year;projectFilter='';tab='erp'}if(['create_doc','admin_template_submit','metric_review_submit','expense_submit','expense_resolve','income_resolve','hr_submit','hr_correction','leave_cancel','certificate_submit','letter_receive'].includes(b.action)){tab='docs';selected=d.id;sent=true}if(b.action.startsWith('calendar_')){calEditing=null;if(b.startDate)calMonth=b.startDate.slice(0,7)}if(b.action.startsWith('announce_'))boardSaved();if(b.action==='roster_save'||b.action==='roster_fill')rosterSaved(b,d);await load();for(const x of main.querySelectorAll('details'))if(opened.includes(x.dataset.metric||x.querySelector('summary')?.textContent))x.open=true;[...main.querySelectorAll('.table-scroll')].forEach((x,i)=>x.scrollLeft=scrolled[i]||0);window.scrollTo(0,sent?0:scrollY);say(sent?sentWords(d.id):'처리되었습니다.')}catch(e){say(e.message);if(e.status===409&&b.action.startsWith('calendar_'))void calConflict()}finally{busy=false;current.forEach(x=>x.disabled=false)}}
main.addEventListener('submit',e=>{e.preventDefault();if(busy){say('처리가 끝난 뒤 다시 눌러 주세요.');return}const f=e.target,b=Object.fromEntries(new FormData(f));b.action=f.dataset.action;if(b.action==='compose_document'){saveComposer(f,true);return}if(b.action==='doc_search'){docQuery=String(b.query||'').trim().slice(0,150);docStatus=b.status||'';serverDocList=null;void searchDocs();return}if(b.action==='admin_template_submit'&&!leaveComposer())return;if(migrationSubmit(b,f)||backupSubmit(b,f)||shareSubmit(b,f)||orgSettingsSubmit(b,f)||presetSubmit(b,f)||ledgerSubmit(b,f)||treasurySubmit(b,f)||paySubmit(b,f)||peopleSubmit(b,f)||calendarSubmit(b)||boardSubmit(b)||letterSubmit(b,f))return;if(b.action==='year_copy'){b.confirmYear=Number(b.year)+1;if(!confirm(b.confirmYear+'년 사업·예산·성과지표 초기 구성을 생성할까요? 기존 자료는 변경하지 않습니다.'))return}if(oddShift(b))return;if(b.action==='invite'){void inviteStaff(b);return}if(b.action==='create_doc')b.approvers=chain.slice();action(withCoop(withFiles(rosterSubmit(operationsSubmit(adminSettingsSubmit(hrAdvancedSubmit(accountingSubmit(moduleSubmit(b,f),f),f),f))),f),f))});
main.addEventListener('change',e=>{orgSettingsChange(e);if(e.target.dataset.approver!==undefined)chain[+e.target.dataset.approver]=e.target.value});
main.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;if(helpClick(b)||orgSettingsClick(b)||presetClick(b)||delegationClick(b)||startGuideClick(b)||migrationClick(b)||shareClick(b)||metricLinkClick(b)||auditChainClick(b)||inviteLinkClick(b)||lifecycleClick(b)||flowClick(b)||documentClick(b))return;if('menu'in d)toggleMenu();else if(d.open)openOrg(d.open);else if('home'in d)home();else if(d.join){org=d.join;action({action:'join'})}else if(d.tab)show(d.tab);else if(d.doc){void openDocument(d.doc)}else if(d.docPage){void searchDocs(Number(d.docPage))}else if('back'in d){selected='';render()}else if(d.revoke){if(confirm('초대를 취소하시겠습니까?'))action({action:'revoke',email:d.revoke})}else if(d.decision){const doc=lookupDoc(selected),final=d.decision==='final',note=document.getElementById('note');if(d.decision==='reject'&&!note?.value.trim()){say('반려하는 까닭을 먼저 적어 주세요.');note?.focus();return}if(confirm(final?finalizeQuestion(doc):'문서를 '+({approve:'승인',reject:'반려',withdraw:'회수'}[d.decision])+'하시겠습니까?'))action({action:final?'approve':d.decision,...(final?{final}:{}),id:doc.id,version:doc.version,note:document.getElementById('note')?.value||''})}else if('add'in d||'remove'in d){const f=main.querySelector('form'),old=Object.fromEntries(new FormData(f));if('add'in d&&chain.length<8)chain.push('');if('remove'in d)chain.splice(+d.remove,1);render();const nf=main.querySelector('form');for(const [k,v] of Object.entries(old))nf.elements[k].value=v}});
load();
