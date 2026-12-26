/* 기관 설정: 다른 화면이 부르는 표시 도우미와 관리자 설정 화면. */
const orgSettingsDefaults=()=>({v:1,facilityType:'',color:'',
 modules:{budget:true,accounting:true,performance:true,hr:true},positions:[],
 docNumber:{prefix:'',style:'plain',digits:6},hiddenKinds:[],
 workHours:{start:'09:00',end:'18:00',breakMinutes:60},
 approval:{headUserId:'',selfFinal:false,defaultChain:[]},finalApprovers:[],letterClerks:[],shiftWorkers:[],
 shifts:[],memberHours:[],holidays:[],workLimit:{on:true,hours:52,warnHours:4},leaveRule:{basis:'fiscal',extraDays:0},leaveTypes:[['sick','병가'],['family','경조휴가'],['public','공가'],['care','가족돌봄휴가'],['reward','보상휴가']].map(([id,name])=>({id,name,pay:'',limitDays:0,note:''})),calendar:{shareLeave:false},assist:{prompt:false},
 letterhead:{sender:'',zip:'',address:'',phone:'',fax:'',email:'',homepage:''}});
const orgSettingsNow=()=>data?.orgSettings?.settings||orgSettingsDefaults();
const orgModuleOn=key=>orgSettingsNow().modules[key]!==false;
// 직원별 근무시간을 정한 직원은 자기 시간으로 신청서를 채운다.
const workDefaults=()=>{const s=orgSettingsNow(),{start,end,breakMinutes}=(s.memberHours||[]).find(x=>x.userId===data?.user?.id)||s.workHours;return {start,end,breakMinutes}};

const orgThemeKeys=[['--brand','brand'],['--brand-dark','brandDark'],['--tint','tint']];
function orgPaint(style,theme){for(const [name,key] of orgThemeKeys)theme?style.setProperty(name,theme[key]):style.removeProperty(name)}
function applyOrgTheme(){
 const theme=data?.orgSettings?.theme,style=document.documentElement?.style;
 if(style)orgPaint(style,theme);
 document.querySelector?.('meta[name="theme-color"]')?.setAttribute('content',theme?theme.brand:'#ffffff');
}
// 가로로 긴 로고도 찌그러지지 않게 높이를 맞추고 폭은 세 배까지만 쓴다.
function orgLogoHtml(size){
 const logo=data?.orgSettings?.logo;
 return logo?'<img src="'+esc(logo)+'" alt="" height="'+Number(size)+'" style="width:auto;max-width:'+Number(size)*3+'px;object-fit:contain">':'';
}

// 번호와 이름표는 줄 끝에서 갈라지지 않게 줄바꿈 없는 공백을 쓴다.
const orgNbsp=x=>String(x).replace(/\s+/g,'\u00a0');
function orgFormatNo(canonical,{prefix,style,digits}){
 const m=/^(\d{4})-(\d+)$/.exec(canonical??'');
 if(!m)return String(canonical??'');
 const no=m[1]+'-'+m[2].replace(/^0+(?=\d)/,'').padStart(digits,'0');
 return style==='ho'?(prefix?prefix+'\u00a0':'')+'제'+no+'호':(prefix?prefix+'-':'')+no;
}
const docNo=canonical=>orgFormatNo(canonical,orgSettingsNow().docNumber);
function docNoQuery(text){
// 검색어 전체가 우리 기관 번호 모양일 때만 저장된 번호로 바꾼다. 기본 형식은 저장된 모양과 같아 바꿀 것이 없다.
 const {prefix,style,digits}=orgSettingsNow().docNumber;
 const m=prefix||style==='ho'||digits<6?/^\s*(?:([가-힣A-Za-z0-9]+)(-|\s)\s*)?(제?)\s*(\d{4})\s*-\s*(\d{1,6})(호?)\s*$/.exec(text??''):null;
 // 앞머리가 지금 것과 다르면 예전 번호 모양(행복-2026-012, 행복 제2026-12호)일 때만 번호로 본다.
 const ours=m&&(!m[1]||m[1]===prefix||/\D/.test(m[1])&&(m[2]==='-'||m[3]&&m[6]));
 return ours?m[4]+'-'+m[5].padStart(6,'0'):String(text??'');
}

const memberTitle=userId=>data?.orgSettings?.titles?.find(t=>t.user_id===userId)?.title||'';
function memberLabel(userId){
 const m=data.members?.find(x=>x.user_id===userId);
 return m?orgNbsp(m.name+' · '+(memberTitle(userId)||roles[m.role])):'직원';
}
const visibleKinds=current=>{const hidden=orgSettingsNow().hiddenKinds;return kinds.filter(k=>k===current||!hidden.includes(k))};

const orgOwnFinal=userId=>{const a=orgSettingsNow().approval;return !!a.selfFinal&&!!userId&&a.headUserId===userId};
const orgApprovers=()=>(data.members||[]).filter(m=>['admin','manager','finance'].includes(m.role));
const approverCandidates=()=>orgApprovers().filter(m=>m.user_id!==data.user.id||orgOwnFinal(m.user_id));
const defaultChainFor=userId=>orgSettingsNow().approval.defaultChain.filter((id,i,all)=>id!==userId||(i===all.length-1&&orgOwnFinal(userId)));
const isOwnFinal=(doc,index)=>!!doc?.author_id&&doc.approvers?.[index]===doc.author_id;

/* 아래부터 관리자 설정 화면 */
let orgTab='display',orgImageDraft={},orgPreviewTurn=0;
const orgTabs=[['display','기관 표시'],['modules','쓰는 메뉴'],['people','직위'],['work','근무 규칙'],['approval','결재'],['admin','부서·직원·양식'],['presets','설정 묶음·파일']];
const orgActions=['org_profile_save','org_settings_save','org_logo_save','org_seal_save'];
const orgColors=[['#17594e','녹색'],['#1f4b7a','남색'],['#0f5f6b','청록'],['#6a2f5f','자주'],['#6b4423','갈색'],['#33403c','먹색'],['#4a3d8f','보라'],['#4f5a1f','올리브']];
const orgDefaultTheme={brand:'#17594e',brandDark:'#0f463d',tint:'#e9f0ec'};
// 가운뎃점 뒤에서 줄이 갈라지지 않게 묶는다.
const orgBudgetName='<span style="white-space:nowrap">예산·지출</span>';
const orgModuleRows=[
 ['budget','예산·지출','끄면 '+orgBudgetName+' 화면과 지출 품의 쓰기가 사라집니다.'],
 ['accounting','회계','끄면 회계 화면과 결의서 쓰기가 사라집니다. '+orgBudgetName+'과 함께 씁니다.'],
 ['performance','사업 실적','끄면 사업 실적 화면과 실적 입력이 사라집니다.'],
 ['hr','근태·초과근무','끄면 출퇴근 기록과 휴가·초과근무 신청이 사라집니다.']];
const orgVersion=()=>data.orgSettings?.version??0;
const orgOption=(value,label,selected)=>'<option value="'+esc(value)+'"'+(selected?' selected':'')+'>'+esc(label)+'</option>';
const orgPanel=(title,intro,section,html,button)=>'<section class="panel"><h2>'+title+'</h2>'+(intro?'<p class="muted">'+intro+'</p>':'')+
 '<form class="workform" data-action="org_settings_save"><input type="hidden" name="section" value="'+section+'">'+html+'<div class="actions"><button class="primary">'+button+'</button></div></form></section>';
const orgCheck=(name,label,checked,hint='')=>'<p><label style="display:flex;align-items:center;min-height:var(--tap);margin:0"><input type="checkbox" name="'+esc(name)+'"'+(checked?' checked':'')+(hint?' aria-describedby="org-hint-'+esc(name)+'"':'')+'>'+esc(label)+'</label>'+(hint?'<span class="muted" id="org-hint-'+esc(name)+'">'+hint+'</span>':'')+'</p>';

const orgImagePanel=(key,title,intro,html)=>'<section class="panel"><h2>'+title+'</h2><p class="muted">'+intro+'</p><form class="workform" data-action="org_'+key+'_save"><div data-org-image-preview>'+(html||'<p class="empty">아직 넣지 않았습니다.</p>')+'</div><label>그림 파일<input type="file" accept="image/png,image/jpeg" data-org-image="'+key+'"></label><div class="actions"><button class="primary">'+title.split(' ')[0]+' 저장</button>'+(html?'<button type="button" data-org-image-remove="'+key+'">'+title.split(' ')[0]+' 지우기</button>':'')+'</div></form></section>';
function orgDisplayTab(s){
 const logo=orgLogoHtml(80),color=s.color,l=s.letterhead||orgSettingsDefaults().letterhead;
 const seal=data.orgSettings?.seal?'<img src="'+esc(data.orgSettings.seal)+'" alt="지금 쓰는 직인" height="90">':'';
 return '<section class="panel"><h2>기관 이름</h2><p class="muted">화면 위쪽과 인쇄한 문서에 나옵니다.</p><form class="workform" data-action="org_profile_save"><label>기관 이름<input name="name" maxlength="80" required value="'+esc(data.organization.name)+'"></label><div class="actions"><button class="primary">기관 이름 저장</button></div></form></section>'+
 orgImagePanel('logo','로고 (CI)','화면 위쪽과 모든 결재 문서에 들어갑니다. PNG나 JPEG 그림을 고르세요. 크기는 알아서 줄입니다.',logo)+
 orgImagePanel('seal','직인','결재가 끝난 공문의 발신 명의 옆에 찍힙니다. 바탕이 투명한 PNG가 가장 깔끔합니다. 결재 전 문서에는 나오지 않습니다.',seal)+
 orgPanel('공문에 적을 기관 정보','공문 아래쪽에 적힙니다. 비워 둔 칸은 빠집니다.','letterhead','<div class="form-grid">'+[['sender','발신 명의',60,'예: 햇살종합사회복지관장'],['phone','전화',30,''],['fax','팩스',30,''],['email','이메일',80,''],['zip','우편번호',10,''],['address','주소',120,''],['homepage','홈페이지',100,'']].map(([k,label,max,hint])=>'<label>'+label+'<input name="'+k+'" maxlength="'+max+'" placeholder="'+hint+'" value="'+esc(l[k])+'"></label>').join('')+'</div>','기관 정보 저장')+
 orgPanel('대표색','버튼과 링크, 지금 보는 메뉴에 쓰는 색입니다.','display',
  '<input type="hidden" name="color" value="'+esc(color)+'"><div class="swatches" role="group" aria-label="미리 고른 색">'+orgColors.map(([hex,label])=>'<button type="button" data-org-color="'+hex+'" aria-pressed="'+(hex===color)+'" style="background:'+hex+';color:#fff;font-size:12px">'+label+'</button>').join('')+'</div>'+
  '<label>직접 고르기<input type="color" data-org-color-custom value="'+esc(color||orgDefaultTheme.brand)+'"></label><p><button type="button" data-org-color="" aria-pressed="'+!color+'">기본 색으로 되돌리기</button></p>'+
  '<h3>미리보기</h3><p data-org-color-name>'+esc(orgColorName(color))+'</p><div class="actions" data-org-sample aria-hidden="true"><span class="button primary">문서 쓰기</span><a class="button"><u data-org-sample-link>문서 열기</u></a><span class="button" data-org-sample-menu>결재함</span></div><p class="muted" role="status" data-org-color-note></p>','색 저장');
}
const orgColorName=color=>'고른 색: '+(color?orgColors.find(([hex])=>hex===color)?.[1]||'직접 고른 색':'기본 색');

const orgModulesTab=s=>orgPanel('쓰는 메뉴','안 쓰는 메뉴는 끄세요. 자료는 지워지지 않고, 다시 켜면 그대로 나옵니다.','modules',
 '<fieldset><legend>쓸 메뉴 고르기</legend>'+orgModuleRows.map(([key,label,hint])=>orgCheck(key,label,s.modules[key],hint)).join('')+'</fieldset><p>'+orgBudgetName+'과 사업 실적을 모두 끄면 사업 현황도 사라집니다.</p><p class="notice">진행 중인 문서는 결재함과 홈에서 끝까지 처리할 수 있습니다.</p>','메뉴 저장')+
 orgPanel('AI 부탁 글','직원이 쓰는 Claude나 ChatGPT에 붙여넣을 글을 문서 쓰기 화면에서 만들어 줍니다. 복지온이 AI에 접속하거나 자료를 보내지는 않습니다.','assist',
  orgCheck('prompt','문서 쓰기에 AI에게 초안 부탁하기를 보여 줍니다',s.assist?.prompt,'켜기 전에 직원에게 이용자 정보를 AI에 넣지 않도록 알려 주세요. 개인 요금제는 설정에 따라 대화가 AI 학습에 쓰일 수 있습니다.'),'AI 부탁 글 저장');

function orgPositionRow({name,was},i,all){
 const n=i+1;
 return '<li class="row"><input type="hidden" name="was'+i+'" value="'+esc(was)+'"><label style="flex:1 1 180px;margin:0">직위 '+n+'<input name="position'+i+'" maxlength="20" required value="'+esc(name)+'"></label><div class="row">'+
  [['up','위로',i===0],['down','아래로',i===all.length-1],['remove','삭제',false]].map(([move,label,off])=>'<button type="button" data-org-position="'+move+'" data-index="'+i+'" aria-label="직위 '+n+' '+label+'"'+(off?' disabled':'')+'>'+label+'</button>').join('')+'</div></li>';
}
const orgPositionList=rows=>rows.length?rows.map(orgPositionRow).join(''):'<li class="empty">아직 직위가 없습니다. 관장, 국장처럼 쓰는 이름을 넣으세요.</li>';
function orgPositionRows(b){const rows=[];for(let i=0;'position'+i in b;i++)rows.push({name:b['position'+i],was:b['was'+i]||''});return rows}
function orgPeopleTab(s){
 return orgPanel('직위','우리 기관에서 쓰는 직위를 12개까지 넣습니다. 권한과는 따로입니다.','positions',
  '<ul class="list" data-org-positions>'+orgPositionList(s.positions.map(name=>({name,was:name})))+'</ul><p><button type="button" data-org-position="add"'+(s.positions.length>=12?' disabled':'')+'>직위 추가</button></p><p class="muted">이름을 바꾸면 그 직위를 쓰는 직원에게도 바로 적용됩니다.</p>','직위 저장');
}

const orgNoExample=config=>orgFormatNo(new Date().getFullYear()+'-000012',config);
const orgNoConfig=b=>({prefix:String(b.prefix||'').trim(),style:b.style,digits:Number(b.digits)});
function orgApprovalTab(s){
 const a=s.approval,n=s.docNumber,people=orgApprovers();
 const options=(selected,empty)=>orgOption('',empty,!selected)+people.map(m=>orgOption(m.user_id,memberLabel(m.user_id),m.user_id===selected)).join('');
 return orgPanel('결재 규칙','결재할 수 있는 권한을 가진 직원만 목록에 나옵니다.','approval',
  '<label>기관장<select name="headUserId">'+options(a.headUserId,'정하지 않음')+'</select></label>'+
  orgCheck('selfFinal','기관장이 올린 문서는 기관장이 직접 최종 결재합니다',a.selfFinal,'켜도 자동으로 승인되지 않습니다. 결재함에서 승인하세요.')+
  '<fieldset><legend>기본 결재선</legend><p class="muted">문서를 쓸 때 미리 채워집니다. 작성자가 바꿔도 됩니다.</p><div class="form-grid">'+[0,1,2,3].map(i=>'<label>'+(i+1)+'번째 결재자<select name="chain'+i+'">'+options(a.defaultChain[i],'없음')+'</select></label>').join('')+'</div></fieldset>','결재 규칙 저장')+
 orgPanel('전결권','전결권이 있는 직원은 자기 차례에 남은 결재를 생략하고 문서를 끝낼 수 있습니다. 기관장이 자리를 비울 때를 대비해 사무국장에게 주는 경우가 많습니다.','finalApprovers',
  people.length?'<fieldset><legend>전결할 수 있는 직원</legend>'+people.map(m=>orgCheck('final:'+m.user_id,memberLabel(m.user_id),(s.finalApprovers||[]).includes(m.user_id))).join('')+'</fieldset><p class="muted">지출 문서도 전결할 수 있습니다. 전결한 사람과 시각은 결재란과 활동 기록에 남습니다.</p>':'<p class="muted">결재할 수 있는 직원이 없습니다.</p>','전결권 저장')+
 orgPanel('공문 대장 담당자','받은 공문과 결재가 끝난 공문을 모두 보고, 대장에 보낸 기록과 처리 결과를 적습니다. 서무를 맡은 직원에게 줍니다.','letterClerks',
  '<fieldset><legend>담당 직원</legend>'+data.members.filter(m=>!['retired','admin'].includes(m.role)).map(m=>orgCheck('letter:'+m.user_id,memberLabel(m.user_id),(s.letterClerks||[]).includes(m.user_id))).join('')+'</fieldset><p class="muted">기관 관리자는 고르지 않아도 모두 봅니다. 다른 직원은 자기가 올렸거나 맡았거나 결재한 공문만 봅니다.</p>','대장 담당자 저장')+
 orgPanel('문서번호','연도와 일련번호를 어떻게 적을지 정합니다.','docNumber',
  '<div class="form-grid"><label>번호 앞머리 (선택)<input name="prefix" maxlength="12" pattern="[가-힣A-Za-z0-9]*" title="한글, 영문, 숫자만 띄어쓰기 없이 넣으세요." placeholder="예: 행복" value="'+esc(n.prefix)+'"></label><label>적는 방식<select name="style">'+orgOption('plain','연도-번호',n.style!=='ho')+orgOption('ho','제 연도-번호 호',n.style==='ho')+'</select></label><label>번호 자릿수<select name="digits">'+[1,2,3,4,5,6].map(d=>orgOption(d,d===1?'1자리 (0을 붙이지 않음)':d+'자리',d===n.digits)).join('')+'</select></label></div>'+
  '<p role="status">예시: <strong data-org-no>'+esc(orgNoExample(n))+'</strong></p><p class="notice">이미 인쇄한 문서와 번호 표기가 달라집니다. 연도와 일련번호는 바뀌지 않습니다.</p>','번호 형식 저장')+
 orgPanel('문서 종류','안 쓰는 종류를 문서 쓰기 화면에서 숨깁니다.','kinds',
  '<fieldset><legend>숨길 문서 종류</legend>'+kinds.filter(k=>k!=='일반 기안').map(k=>orgCheck('hide:'+k,k,s.hiddenKinds.includes(k))).join('')+'</fieldset><p class="muted">이미 쓴 문서와 임시저장은 그대로 열립니다.</p>','문서 종류 저장');
}

function renderOrgSettings(box){
 if(data.role!=='admin')return;
 const s=orgSettingsNow(),tabs={display:orgDisplayTab,modules:orgModulesTab,people:orgPeopleTab,work:orgWorkTab,approval:orgApprovalTab};
 orgImageDraft={};orgPreviewTurn++;
 box.innerHTML='<div class="home-top"><div><h1>기관 설정</h1><p>여기서 바꾼 내용은 모든 직원 화면에 적용됩니다.</p></div></div>'+
  '<div class="subtabs" style="flex-wrap:wrap" role="group" aria-label="기관 설정 항목">'+orgTabs.map(([k,v])=>'<button type="button" data-org-tab="'+k+'" aria-pressed="'+(k===orgTab)+'">'+v+'</button>').join('')+'</div><div data-org-body>'+(tabs[orgTab]?.(s)||'')+'</div>';
 const body=box.querySelector('[data-org-body]');
 if(orgTab==='display')orgPaintSample(box,data.orgSettings?.theme||orgDefaultTheme);
 if(orgTab==='admin')renderAdminSettings(body);
 if(orgTab==='presets'){if(typeof renderPresetPanel==='function')renderPresetPanel(body);else body.innerHTML='<p class="empty">설정 묶음을 아직 쓸 수 없습니다.</p>'}
}

// 미리보기는 저장 전 색을 견본 부품에만 입힌다. 대비 계산은 서버가 한다.
function orgPaintSample(root,theme){
 const sample=root.querySelector('[data-org-sample]');
 if(!sample?.style)return;
 orgPaint(sample.style,theme);
 sample.querySelector('[data-org-sample-link]').style.color='var(--brand)';
 Object.assign(sample.querySelector('[data-org-sample-menu]').style,{background:'var(--tint)',color:'var(--brand-dark)',borderColor:'transparent'});
}
async function orgPreviewColor(form,color){
 const turn=++orgPreviewTurn,note=form.querySelector('[data-org-color-note]');
 form.elements.color.value=color;form.dataset.dirty='1';note.textContent='';
 for(const b of form.querySelectorAll('[data-org-color]'))b.setAttribute('aria-pressed',String(b.dataset.orgColor===color));
 form.querySelector('[data-org-color-name]').textContent=orgColorName(color);
 if(!color){orgPaintSample(form,orgDefaultTheme);return}
 form.querySelector('[data-org-color-custom]').value=color;
 try{
  const theme=await api({action:'org_theme_preview',color});
  if(turn!==orgPreviewTurn)return;
  orgPaintSample(form,theme);
  note.textContent=[theme.adjusted&&'글자가 잘 보이도록 조금 어둡게 맞췄습니다.',theme.reddish&&'반려·삭제 버튼과 비슷한 색입니다. 다른 색을 권합니다.'].filter(Boolean).join(' ');
 }catch(e){if(turn===orgPreviewTurn)say(e.message)}
}

// 인쇄해도 흐리지 않게 되도록 크게 두고, 용량을 넘으면 조금씩 줄인다.
async function orgShrinkImage(file,limit,mayFlatten){
 for(const side of [480,360,260,180,120]){const url=await orgScaleImage(file,side,limit,mayFlatten);if(url)return url}
 return '';
}
async function orgScaleImage(file,side,limit,mayFlatten){
 const image=await createImageBitmap(file),scale=Math.min(1,side/Math.max(image.width,image.height));
 const canvas=document.createElement('canvas');
 canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
 const pen=canvas.getContext('2d');pen.drawImage(image,0,0,canvas.width,canvas.height);
 let logo=canvas.toDataURL('image/png');
 if(logo.length>limit&&mayFlatten){
  // JPEG에는 투명한 곳이 없어 흰 종이를 먼저 깐다.
  pen.globalCompositeOperation='destination-over';pen.fillStyle='#fff';pen.fillRect(0,0,canvas.width,canvas.height);
  logo=canvas.toDataURL('image/jpeg',.85);
 }
 return logo.length>limit?'':logo;
}
async function orgPickImage(input){
 const key=input.dataset.orgImage,label=key==='logo'?'로고':'직인';
 const file=input.files[0],preview=input.form.querySelector('[data-org-image-preview]');
 delete orgImageDraft[key];if(!file)return;
 let logo='',message='더 단순한 그림을 골라 주세요.';
 try{if(!['image/png','image/jpeg'].includes(file.type))throw 0;logo=await orgShrinkImage(file,key==='logo'?60000:40000,key==='logo')}catch{message='그림을 열지 못했습니다. PNG나 JPEG 파일을 골라 주세요.'}
 if(!input.isConnected||input.files[0]!==file)return;
 if(!logo){input.value='';say(message);return}
 orgImageDraft[key]=logo;
 preview.innerHTML='<img src="'+esc(logo)+'" alt="저장할 '+label+' 미리보기" style="max-width:100%;max-height:120px"><p class="muted">아직 저장하지 않았습니다. '+label+' 저장을 누르세요.</p>';
}

// 저장하면 화면을 다시 그리므로, 같은 탭의 다른 칸에 고친 내용이 있으면 먼저 묻는다.
function orgMayLeave(except){
 const rest=[...(main.querySelectorAll('form[data-dirty]')||[])].filter(f=>f!==except);
 if(rest.length&&!confirm('저장하지 않은 내용이 있습니다. 버리고 계속할까요?'))return false;
 for(const f of rest)delete f.dataset.dirty;return true;
}

function orgSectionValue(b){
 const rule=workRuleValue(b);if(rule!==undefined)return rule;
 if(b.section==='display')return {color:b.color||''};
 if(b.section==='modules')return Object.fromEntries(orgModuleRows.map(([key])=>[key,!!b[key]]));
 if(b.section==='positions')return orgPositionRows(b).map(({name,was})=>{const next=name.trim();return was&&was!==next?{name:next,was}:{name:next}});
 if(b.section==='docNumber')return orgNoConfig(b);
 if(b.section==='letterhead')return Object.fromEntries(Object.keys(orgSettingsDefaults().letterhead).map(k=>[k,String(b[k]||'').trim()]));
 if(b.section==='assist')return {prompt:!!b.prompt};
 if(b.section==='kinds')return kinds.filter(k=>b['hide:'+k]);
 if(b.section==='finalApprovers')return orgApprovers().map(m=>m.user_id).filter(id=>b['final:'+id]);
 if(b.section==='letterClerks')return data.members.map(m=>m.user_id).filter(id=>b['letter:'+id]);
 if(b.section==='shiftWorkers')return data.members.map(m=>m.user_id).filter(id=>b['shift:'+id]);
 if(b.section==='workHours')return {start:b.start,end:b.end,breakMinutes:Number(b.breakMinutes)};
 return {headUserId:b.headUserId||'',selfFinal:!!b.selfFinal,defaultChain:[0,1,2,3].map(i=>b['chain'+i]).filter(Boolean)};
}
// 서버도 같은 것을 확인한다. 여기서는 무엇을 고칠지 쉬운 말로 먼저 알린다.
function orgProblem(section,value){
 const repeated=xs=>new Set(xs).size!==xs.length;
 if(section==='positions'){
  if(value.some(x=>!x.name))return '비어 있는 직위를 채우거나 삭제하세요.';
  if(repeated(value.map(x=>x.name.normalize('NFKC').replace(/\s/g,'').toLowerCase())))return '같은 직위가 두 번 있습니다.';
 }
 if(section==='workHours'){
  const minutes=t=>{const [h,m]=t.split(':');return h*60+ +m},length=minutes(value.end)-minutes(value.start);
  if(length<=0)return '끝나는 시각을 시작 시각보다 늦게 넣으세요.';
  if(length-value.breakMinutes<60||length-value.breakMinutes>720)return '휴게시간을 뺀 근무시간을 1~12시간으로 맞추세요.';
 }
 const rule=workRuleProblem(section,value);if(rule)return rule;
 if(section==='letterClerks'&&value.length>8)return '공문 대장 담당자는 8명까지 정할 수 있습니다.';
 if(section==='finalApprovers'&&value.length>8)return '전결권은 8명까지 줄 수 있습니다.';
 if(section==='approval'){
  if(value.selfFinal&&!value.headUserId)return '기관장을 먼저 고르세요.';
  if(repeated(value.defaultChain))return '기본 결재선에 같은 사람이 두 번 있습니다.';
 }
 return '';
}
function orgSettingsSubmit(b,form){
 if(!orgActions.includes(b.action))return false;
 let request;
 if(b.action==='org_profile_save'){
  request={action:b.action,name:b.name.trim(),expectedName:data.organization.name};
  if(!request.name){say('기관 이름을 넣으세요.');return true}
 }else if(b.action!=='org_settings_save'){
  const key=b.action==='org_logo_save'?'logo':'seal';
  if(!orgImageDraft[key]){say('그림 파일을 먼저 고르세요.');return true}
  request={action:b.action,[key]:orgImageDraft[key],version:orgVersion()};
 }else{
  const value=orgSectionValue(b),problem=orgProblem(b.section,value);
  if(problem){say(problem);return true}
  request={action:b.action,section:b.section,value,version:orgVersion()};
  const was=b.section==='approval'&&orgSettingsNow().approval.headUserId,held=was&&value.headUserId&&was!==value.headUserId?(data.adminSettings?.templates||[]).filter(t=>t.approvers.includes(was)).length:0;
  if(held)request.swapHead=confirm('양식 '+held+'개의 결재선에 이전 기관장 '+name(was)+'님이 들어 있습니다. 새 기관장 '+name(value.headUserId)+'님으로 바꿀까요?');
 }
 if(orgMayLeave(form))action(request);
 return true;
}

function orgMovePosition(button){
 const form=button.form,move=button.dataset.orgPosition,i=Number(button.dataset.index),rows=orgPositionRows(Object.fromEntries(new FormData(form)));
 let focus;
 if(move==='add'){if(rows.length>=12)return;rows.push({name:'',was:''});focus='[name="position'+(rows.length-1)+'"]'}
 else if(move==='remove'){
  const was=rows[i].was,users=was?(data.members||[]).filter(m=>m.role!=='retired'&&memberTitle(m.user_id)===was).length:0;
  if(users){say('이 직위를 쓰는 직원이 '+users+'명 있습니다. 먼저 그 직원의 직위를 바꾸세요.');return}
  rows.splice(i,1);focus=rows.length?'[name="position'+Math.min(i,rows.length-1)+'"]':'[data-org-position="add"]';
 }else{
  const to=i+(move==='up'?-1:1);
  if(!rows[to])return;
  [rows[i],rows[to]]=[rows[to],rows[i]];
  // 맨 끝에 닿으면 그 버튼이 꺼지므로 반대쪽 버튼에 초점을 둔다.
  const next=to===0?'down':to===rows.length-1?'up':move;
  focus='[data-org-position="'+next+'"][data-index="'+to+'"]';say((to+1)+'번째로 옮겼습니다.');
 }
 form.dataset.dirty='1';
 form.querySelector('[data-org-positions]').innerHTML=orgPositionList(rows);
 form.querySelector('[data-org-position="add"]').disabled=rows.length>=12;
 form.querySelector(focus)?.focus();
}
function orgSettingsClick(button){
 const d=button.dataset;
 if(d.orgStart){orgTab=d.orgStart;return false}
 if('orgTab' in d){
  if(d.orgTab===orgTab||!orgMayLeave())return true;
  orgTab=d.orgTab;
  const box=document.getElementById('section');renderOrgSettings(box);
  box.querySelector('[data-org-tab="'+orgTab+'"]')?.focus();
 }else if('orgColor' in d)void orgPreviewColor(button.form,d.orgColor);
 else if('orgPosition' in d)orgMovePosition(button);
 else if(d.orgImageRemove){const key=d.orgImageRemove;if(orgMayLeave(button.form)&&confirm((key==='logo'?'로고를':'직인을')+' 지울까요?'))action({action:'org_'+key+'_save',[key]:'',version:orgVersion()})}
 else return false;
 return true;
}
function orgSettingsChange(event){
 const input=event.target,form=input.form;
 if(!form||!orgActions.includes(form.dataset.action))return;
 form.dataset.dirty='1';
 if(input.dataset.orgImage){void orgPickImage(input);return}
 if('orgColorCustom' in input.dataset){void orgPreviewColor(form,input.value.toLowerCase());return}
 const section=form.elements.section?.value;
 if(section==='docNumber')form.querySelector('[data-org-no]').textContent=orgNoExample(orgNoConfig(Object.fromEntries(new FormData(form))));
 if(section==='modules'){
  const {budget,accounting}=form.elements;
  if(input===accounting&&accounting.checked&&!budget.checked){budget.checked=true;say('회계를 쓰려면 예산·지출도 필요해서 함께 켰습니다.')}
  if(input===budget&&!budget.checked&&accounting.checked){accounting.checked=false;say('회계는 예산·지출과 함께 써서 같이 껐습니다.')}
 }
}
