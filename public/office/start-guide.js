/* 역할별 시작 안내. 완료 여부는 data에서 계산하고, 계산할 수 없는 것만 marks를 쓴다. */
const guideButton=(label,attrs,primary)=>'<button type="button"'+(primary?' class="primary"':'')+' '+attrs+'>'+label+'</button>';
const guideActions=(...items)=>'<div class="actions">'+items.join('')+'</div>';
const guideDemo='<a href="/demo/index.html">체험판에서 먼저 연습</a>';

function guideSteps(data,marks,host){
 const me=data.user.id,role=data.role,settings=data.orgSettings?.settings,modules=data.modules||{};
 const on=key=>settings?.modules?.[key]!==false,marked=item=>marks.includes(item);
 const active=data.members.filter(m=>m.role!=='retired'),others=active.filter(m=>m.user_id!==me);
 const docs=data.documents||[],mine=docs.filter(d=>d.author_id===me);
 const approvers=others.filter(m=>['admin','manager','finance'].includes(m.role));
 const year=new Date(Date.now()+32400000).getUTCFullYear();
 const steps=[],add=(id,title,done,body,actions)=>steps.push({id,title,done:!!done,body,actions});

 const adminSteps=()=>{
  if(typeof presetPickerHtml==='function')add('A1','시설 유형 고르기',settings?.facilityType||marked('preset_skipped'),
   '<p>비슷한 유형을 고르면 메뉴와 양식을 채워 줍니다.</p>'+presetPickerHtml(),
   guideActions(guideButton('건너뛰기','data-guide-mark="preset_skipped"')));
  const invited=(data.invitations||[]).length;
  add('A2','직원 초대',others.length||marked('solo'),
   '<p>'+(invited?invited+'명이 아직 초대를 수락하지 않았습니다.':'직원을 초대하면 결재를 나눠 맡길 수 있습니다.')+'</p>',
   guideActions(guideButton('직원 초대','data-tab="members"',true),guideButton('당분간 혼자 씁니다','data-guide-mark="solo"')));
  add('A3','결재 방식 정하기',settings?.approval?.headUserId,
   '<p>기관 설정의 결재 탭에서 기관장을 정하세요.</p><p>본인 전결을 켜면 혼자서도 결재를 마칩니다.</p>',
   guideActions(guideButton('결재 설정 열기','data-tab="settings" data-org-start="approval"',true)));
  add('A4','문서 한 건 결재 끝내기',docs.some(d=>d.status==='approved'),
   '<p>문서를 올리고 승인까지 한 번 해 보세요.</p>',
   guideActions(guideButton('문서 쓰기','data-tab="write"',true),guideDemo));
  add('A5','백업 파일 받아 두기',marked('backup_done'),
   '<p>컴퓨터가 고장 나도 자료를 지킬 수 있게 받아 두세요.</p>',
   guideActions(guideButton('백업 화면 열기','data-tab="backup"',true),guideButton('받아 두었습니다','data-guide-mark="backup_done"')));
  if(/^(localhost|127(\.\d+){3}|\[?::1\]?)$/.test(host))add('A6','접속 주소 확인',marked('address_checked'),
   '<p>지금 주소는 이 컴퓨터에서만 열립니다.</p><p>다른 직원이 쓰려면 기관 주소를 만들어야 합니다.</p><p><a href="https://github.com/dawith-ai/bokjion-office/blob/main/docs/install-small.md" target="_blank" rel="noopener">설치 안내 보기</a></p>',
   guideActions(guideButton('확인했습니다','data-guide-mark="address_checked"',true)));
 };

 const profile=()=>{
  const title=data.orgSettings?.titles?.find(t=>t.user_id===me)?.title;
  const assigned=data.adminSettings?.memberDepartments?.find(a=>a.user_id===me)?.department_id;
  const dept=data.adminSettings?.departments?.find(d=>d.id===assigned)?.name;
  const admins=others.filter(m=>m.role==='admin').map(m=>m.name+'님').join(', ');
  add('S1','내 정보 확인',marked('profile_ok'),
   '<p>'+[data.user.name,title||roles[role],dept].filter(Boolean).map(x=>esc(x).replace(/ /g,'\u00a0')).join(' · ')+'</p>'+
   '<p>틀리면 '+esc(admins||'기관 관리자')+'에게 알려 주세요.</p>',
   guideActions(guideButton('맞습니다','data-guide-mark="profile_ok"',true)));
 };
 const attendance=()=>{if(on('hr'))add('S2','출근 기록 남기기',(modules.attendance||[]).some(x=>x.user_id===me),
  '<p>홈 위쪽의 출근하기와 같은 버튼입니다.</p>',
  guideActions(guideButton('출근하기','data-clock="attendance_in"',true)))};
 const firstDecision=()=>add('M1','첫 결재 처리하기',docs.some(d=>{const i=d.approvers.indexOf(me);return i>=0&&(d.status==='approved'||i<d.step||d.status==='rejected'&&i===d.step)}),
  '<p>내 차례가 온 문서를 열어 승인하거나 반려하세요.</p>',
  guideActions(guideButton('결재 대기 보기','data-doc-scope="pending"',true)));
 const ownDocuments=()=>{
  add('S3','첫 문서 올리기',mine.length,
   '<p>'+(settings?.approval?.defaultChain?.length?'결재선은 기관이 정한 순서로 채워져 있습니다.':approvers.length?'결재할 사람은 작성 화면에서 고릅니다.':'결재자가 없어도 작성과 임시저장은 됩니다.')+'</p>',
   guideActions(guideButton('문서 쓰기','data-tab="write"',true),guideDemo));
  add('S4','결재 결과 확인하기',mine.some(d=>d.status==='approved'||d.status==='rejected'),
   '<p>진행 상황은 홈의 내가 올린 문서에 나옵니다.</p>',
   guideActions(guideButton('내 문서 보기','data-doc-scope="mine"',true)));
 };

 const financeSteps=()=>{
  const projects=(modules.projects||[]).filter(p=>p.year===year),ids=new Set(projects.map(p=>p.id));
  // 입력 폼 안의 버튼은 보조 버튼으로 낮춰 단계의 주 버튼을 하나로 유지한다.
  const render=projects.length?typeof homeBudgetForm==='function'&&homeBudgetForm:typeof homeProjectForm==='function'&&homeProjectForm;
  const manual=render?'<details class="work-details"><summary>'+(projects.length?'예산 직접 입력':'사업 하나 직접 입력')+'</summary>'+render().replaceAll(' class="primary"','')+'</details>':'';
  add('F1','올해 사업과 예산 넣기',(modules.budgets||[]).some(b=>ids.has(b.project_id)),
   '<p>쓰던 엑셀 파일이 있으면 그대로 올리세요.</p>',
   guideActions(guideButton('엑셀에서 가져오기','data-migration-open="budgets"',true))+manual);
  add('F2','지출 한 건 끝까지 처리하기',(modules.expenses||[]).some(e=>on('accounting')?e.paid_at:e.status==='approved'),
   '<p>'+(on('accounting')?'품의, 결의, 지급 확인까지 한 번 해 보세요.':'지출 품의를 올려 승인까지 받아 보세요.')+'</p>',
   guideActions(guideButton('지출 품의 올리기','data-setup-target="budget" data-setup-form="expense_submit"',true)));
  if(on('accounting'))add('F3','월별 집계 받아 보기',marked('report_seen'),
   '<p>회계 화면의 CSV 내보내기로 월별 집계를 받습니다.</p>',
   guideActions(guideButton('회계 화면 열기','data-tab="accounting"',true),guideButton('확인했습니다','data-guide-mark="report_seen"')));
 };

 if(role==='admin'){
  adminSteps();
  if(on('budget')&&!others.some(m=>m.role==='finance'))financeSteps();
 }else if(role==='finance'&&on('budget')){profile();firstDecision();financeSteps()}
 else{profile();attendance();if(role!=='staff')firstDecision();ownDocuments()}
 return steps;
}

function guideState(){
 const marks=data.onboarding?.marks||[],steps=guideSteps(data,marks,location.hostname);
 return {marks,steps,left:steps.filter(s=>!s.done).length,hidden:marks.includes('guide_hidden')};
}

function startGuide(){
 const {steps,left,hidden}=guideState();
 if(hidden||!steps.length)return '';
 if(!left){
  // 서버가 표시를 지원할 때만 끝 문구를 보여 준다. 같은 화면을 다시 그려도 한 번만 나온다.
  if(!data.onboarding)return '';
  data.onboarding.marks.push('guide_hidden');
  api({action:'onboarding_mark',item:'guide_hidden'}).catch(e=>say(e.message));
  return '<section class="panel start-guide"><p role="status">준비가 끝났습니다. 이 안내는 이제 보이지 않습니다.</p></section>';
 }
 const open=steps.find(s=>!s.done),secondAdmin=data.role==='admin'&&data.members.filter(m=>m.role==='admin').length<2&&data.members.some(m=>m.user_id!==data.user.id&&m.role!=='retired');
 const item=s=>{
  if(s.done)return '<li class="done"><h3>'+s.title+'<span class="sr-only"> 완료</span></h3></li>';
  const html=s.body+s.actions;
  return '<li><details'+(s===open?' open':'')+'><summary>'+s.title+'</summary>'+(s===open?html:html.replaceAll(' class="primary"',''))+'</details></li>';
 };
 return '<section class="panel start-guide"><div class="row"><h2>'+esc(data.organization.name)+' 시작하기</h2>'+guideButton('안내 접기','data-guide-hide')+'</div>'+
  '<p class="muted">'+steps.length+'단계 중 '+(steps.length-left)+'단계를 마쳤습니다.</p>'+
  (secondAdmin?'<p class="muted">관리자를 한 명 더 두면 비밀번호를 잊어도 안전합니다.</p>':'')+
  '<ol class="start-steps">'+steps.map(item).join('')+'</ol></section>';
}

function startGuideFooter(){
 const {left,hidden}=guideState();
 return hidden&&left?'<p><button type="button" class="doc-link" data-guide-show>시작 안내 다시 보기</button></p>':'';
}

function startGuideClick(button){
 const d=button.dataset;
 if(d.guideMark)action({action:'onboarding_mark',item:d.guideMark});
 else if('guideHide' in d)action({action:'onboarding_mark',item:'guide_hidden'});
 else if('guideShow' in d)action({action:'onboarding_unmark',item:'guide_hidden'});
 else return false;
 return true;
}
