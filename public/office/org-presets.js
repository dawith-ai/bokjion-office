// 설정 묶음 고르기, 설정 파일 내보내기·가져오기 화면.
const presetUi=(()=>{
 const menus={budget:'예산·지출',accounting:'회계',performance:'사업 실적',hr:'근태'};
 const facility={'':'없음','small-day':'소규모 이용시설',residential:'생활·거주시설',center:'센터·복지관'};
 const changeLabels={facilityType:'시설 유형',modules:'쓰는 메뉴',positions:'직위',docNumber:'문서번호',hiddenKinds:'숨기는 문서 종류',workHours:'근무시간',shifts:'근무조',workLimit:'주간 한도',leaveTypes:'휴가 종류','approval.headUserId':'기관장','approval.selfFinal':'기관장 본인 결재'};
 const slotLabels={head:'기관장 자리',manager:'결재 관리자 자리',finance:'회계 담당 자리'};
 let list=null,loading=false,source=null,last=null;

 const person=id=>!id?'없음':typeof memberLabel==='function'?memberLabel(id):data.members?.find(m=>m.user_id===id)?.name||'직원';
 const menuNames=m=>Object.entries(menus).filter(([k])=>m?.[k]).map(([,v])=>v).join(', ')||'없음';
 function value(key,v){
  if(key==='facilityType')return facility[v]??v;
  if(key==='modules')return menuNames(v);
  if(key==='docNumber')return (v.style==='ho'?'제0호 표기':'번호만')+', '+v.digits+'자리';
  if(key==='workHours')return v.start+'~'+v.end+', 휴게\u00a0'+v.breakMinutes+'분';
  if(key==='shifts')return v.map(s=>s.name+'\u00a0'+s.start+'~'+s.end).join(', ')||'없음';
  if(key==='leaveTypes')return v.map(k=>k.name+(k.limitDays?'\u00a0'+k.limitDays+'일':'')).join(', ')||'연차만';
  if(key==='workLimit')return v.on?v.hours+'시간, '+v.warnHours+'시간 전부터':'알리지 않음';
  if(key==='approval.headUserId')return person(v);
  if(key==='approval.selfFinal')return v?'켬':'끔';
  return v.join(', ')||'없음';
 }
 const skipList=items=>items.length?'<h4>건너뛰는 항목</h4><ul class="list">'+items.map(s=>'<li>'+esc(s.name)+' · '+esc(s.reason)+'</li>').join('')+'</ul>':'';
 function resultHtml(){
  if(!last||last.org!==org)return '';
  const a=last.applied;
  return '<p class="notice">설정 '+(a.settings?'적용':'그대로')+', 부서 '+a.departments.length+'개, 양식 '+a.templates.length+'개를 추가했습니다.</p>'+skipList(last.skipped);
 }
 function listHtml(){
  return list?'<ul class="list">'+list.map(p=>'<li class="row"><div><strong>'+esc(p.label)+'</strong><div>'+esc(p.summary)+'</div><div class="muted">양식: '+esc(p.templateNames.join(', '))+'</div></div><div class="actions"><button type="button" data-preset-open="'+esc(p.id)+'" aria-label="'+esc(p.label)+' 미리 보기">미리 보기</button></div></li>').join('')+'</ul>':'<p class="muted">설정 묶음을 불러오는 중입니다.</p>';
 }
 async function loadList(){
  if(list||loading)return;
  loading=true;
  try{
   list=await api({action:'org_preset_list'});
   for(const el of document.querySelectorAll('[data-preset-list]'))el.innerHTML=listHtml();
  }catch(e){
   for(const el of document.querySelectorAll('[data-preset-list]'))el.innerHTML='<p class="muted">'+esc(e.message)+'</p><button type="button" data-preset-retry>다시 불러오기</button>';
  }finally{loading=false}
 }
 function picker(){
  void loadList();
  return '<div data-preset-root><div data-preset-list>'+listHtml()+'</div><div data-preset-preview aria-live="polite"></div></div>';
 }
 function previewHtml(p){
  const menuRow=p.changes.find(c=>c.key==='modules'),closing=Object.keys(menuRow?.before||{}).filter(k=>menuRow.before[k]&&!menuRow.after[k]);
  const rows=p.changes.filter(c=>c!==menuRow||!closing.length).map(c=>'<tr><th scope="row">'+esc(changeLabels[c.key]||c.key)+'</th><td>'+esc(value(c.key,c.before))+'</td><td>'+esc(value(c.key,c.after))+'</td></tr>').join('');
  const slots=p.slots.map(s=>{
   const title=slotLabels[s.slot]||s.slot;
   if(!s.candidates.length)return '<p class="muted">'+title+': 맡을 직원이 없어 결재선에서 뺍니다.</p>';
   if(s.candidates.length===1)return '<p>'+title+': '+esc(person(s.chosen||s.candidates[0]))+'<input type="hidden" name="slot_'+s.slot+'" value="'+esc(s.candidates[0])+'"></p>';
   return '<label>'+title+'<select name="slot_'+s.slot+'"><option value="">선택 안 함</option>'+s.candidates.map(id=>'<option value="'+esc(id)+'"'+(id===s.chosen?' selected':'')+'>'+esc(person(id))+'</option>').join('')+'</select></label>';
  }).join('');
  const added=(title,names)=>'<h4>'+title+'</h4>'+(names.length?'<ul class="list">'+names.map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul>':'<p class="muted">추가할 것이 없습니다.</p>');
  const skipped=[...p.departments.skip.map(name=>({name,reason:'같은 이름의 부서가 있습니다.'})),...p.templates.skip];
  return '<form class="workform" data-action="preset_apply"><h3>적용 전 확인</h3>'+
   (rows?'<div class="table-scroll" tabindex="0" role="region" aria-label="표 가로 스크롤"><table><thead><tr><th scope="col">항목</th><th scope="col">지금</th><th scope="col">적용 후</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<p class="muted">바뀌는 설정이 없습니다.</p>')+
   (closing.length?'<fieldset class="workform"><legend>예산과 회계도 복지온에서 하시나요?</legend><label><input type="radio" name="menus" value="keep" checked> 네. 지금 메뉴를 그대로 둡니다</label><label><input type="radio" name="menus" value="less"> 아니요. '+esc(closing.map(k=>menus[k]).join(', '))+' 메뉴를 숨깁니다</label><p class="muted">숨긴 메뉴는 기관 설정의 "쓰는 메뉴"에서 언제든 다시 켭니다.</p></fieldset>':'')+
   added('추가할 부서',p.departments.add)+added('추가할 양식',p.templates.add)+skipList(skipped)+
   (slots?'<fieldset class="workform"><legend>결재 자리</legend>'+slots+(p.slots.some(s=>s.candidates.length>1)?'<p class="muted">자리를 고르지 않으면 그 양식은 건너뜁니다.</p>':'')+'</fieldset>':'')+
   '<fieldset class="workform"><legend>적용할 것</legend>'+[['settings','설정'],['departments','부서'],['templates','양식']].map(([k,v])=>'<label><input type="checkbox" name="part_'+k+'" checked> '+v+'</label>').join('')+'</fieldset>'+
   '<p class="muted">기존 부서와 양식은 지우거나 덮어쓰지 않습니다.</p><div class="actions"><button class="primary">적용</button></div></form>';
 }
 async function run(task){
  if(busy)return;
  busy=true;
  try{await task()}catch(e){say(e.message)}finally{busy=false}
 }
 async function preview(next,root){
  const activeOrg=org,result=await api({action:'org_settings_import_preview',...next});
  if(org!==activeOrg)return;
  source=next;
  for(const el of document.querySelectorAll('[data-preset-preview]'))el.innerHTML='';
  const shown=root.querySelector('[data-preset-preview]');
  shown.innerHTML=previewHtml(result);
  // 목록이 길어 아래에 열리므로 휴대폰에서도 바로 보이게 옮긴다.
  const title=shown.querySelector?.('h3');
  if(title){title.tabIndex=-1;title.focus({preventScroll:true});title.scrollIntoView({block:'center'})}
  say('미리 보기를 만들었습니다. 아직 바뀐 것은 없습니다.');
 }
 async function apply(b){
  const parts=['settings','departments','templates'].filter(k=>b['part_'+k]);
  if(!parts.length){say('적용할 항목을 하나 이상 골라 주세요.');return}
  const slotMap={};
  for(const slot of Object.keys(slotLabels))if(b['slot_'+slot])slotMap[slot]=b['slot_'+slot];
  const activeOrg=org;
  const result=await api({action:'org_settings_import_apply',...source,parts,slotMap,...(b.menus==='keep'?{keepMenus:true}:{}),version:data.orgSettings?.version??0});
  last={org:activeOrg,...result};
  await load();
  say('적용했습니다. 건너뛴 항목 '+result.skipped.length+'개.');
 }
 async function download(b){
  const file=await api({action:'org_settings_export',label:b.label,includeDepartments:!!b.includeDepartments,templateIds:Object.keys(b).filter(k=>k.startsWith('tpl_')).map(k=>k.slice(4))});
  const url=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)+'\n'],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='bokjion-settings-'+new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'}).replace(/-/g,'')+'.json';
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  say('설정 파일을 내려받았습니다.');
 }
 async function readFile(form){
  const picked=form.elements.settingsFile.files[0];
  if(!picked)return say('설정 파일을 골라 주세요.');
  // 서버 한도(150,000자)보다 훨씬 큰 파일은 읽지 않는다.
  if(picked.size>600000)return say('설정 파일이 너무 큽니다.');
  let file;
  try{file=JSON.parse((await picked.text()).replace(/^\uFEFF/,''))}catch{return say('설정 파일이 아닙니다.')}
  await preview({file},form.closest('[data-preset-root]'));
 }
 function panel(box){
  const templates=data.adminSettings?.templates??[];
  box.innerHTML='<section class="panel"><h2>설정 묶음</h2><p class="muted">시설에 맞는 묶음을 골라 먼저 미리 봅니다.</p>'+resultHtml()+picker()+'</section>'+
  '<section class="panel"><h2>설정 파일 내보내기</h2><p class="muted">직원 정보, 로고, 색, 번호 앞머리는 담지 않습니다.</p><p class="notice">양식 본문에 기관 이름이나 사람 이름이 있으면 지우고 공유하세요.</p><form class="workform" data-action="preset_export">'+
   '<label>파일 이름표<input name="label" maxlength="60" required placeholder="예: 우리 시설 기본 설정"></label>'+
   '<fieldset class="workform"><legend>실을 양식 (12개까지)</legend>'+(templates.length?templates.map(t=>'<label><input type="checkbox" name="tpl_'+esc(t.id)+'"> '+esc(t.name)+'</label>').join(''):'<p class="muted">등록된 양식이 없습니다.</p>')+'</fieldset>'+
   '<label><input type="checkbox" name="includeDepartments"> 부서 이름도 담기</label>'+
   '<div class="actions"><button class="primary">설정 파일 내보내기</button></div></form></section>'+
  '<section class="panel"><h2>설정 파일 가져오기</h2><p class="muted">미리 본 뒤에 적용합니다. 지우는 것은 없습니다.</p><div data-preset-root><form class="workform" data-action="preset_file"><label>설정 파일<input type="file" name="settingsFile" accept=".json,application/json" required></label><div class="actions"><button class="primary">파일 미리 보기</button></div></form><div data-preset-preview aria-live="polite"></div></div></section>';
 }
 function click(button){
  const d=button.dataset;
  if(d.presetRetry!==undefined){void loadList();return true}
  if(!d.presetOpen)return false;
  const root=button.closest('[data-preset-root]');
  void run(()=>preview({presetId:d.presetOpen},root));
  return true;
 }
 function submit(b,form){
  const task={preset_apply:()=>apply(b),preset_export:()=>download(b),preset_file:()=>readFile(form)}[b.action];
  if(!task)return false;
  void run(task);
  return true;
 }
 return {panel,picker,click,submit,previewHtml};
})();
function renderPresetPanel(box){presetUi.panel(box)}
function presetPickerHtml(){return presetUi.picker()}
function presetClick(button){return presetUi.click(button)}
function presetSubmit(b,form){return presetUi.submit(b,form)}
