let editingDraft=null,composerState=null,saveTimer=null,saveFlight=null,savedKey=null,saveConflict=false,composerEpoch=0,kindMemory={};
const composerForm=()=>main.querySelector('form[data-action="compose_document"]');
function composerKey(v){return JSON.stringify([v.kind,v.title,v.body,v.approvers,v.cooperators||[],v.template?.id||null,v.template?.version||null,v.fieldValues||null,v.metricLinks||[]])}
function activeTemplate(){return composerState?.template||editingDraft?.template||null}
function composerPayload(v){const {template,fieldValues,metricLinks,shares,...fields}=v;return template?{...fields,templateId:template.id,templateVersion:template.version,fieldValues}:fields}
function saveStatus(message){const e=main.querySelector('[data-composer-status]');if(e)e.textContent=message}
function resetComposer(){clearTimeout(saveTimer);saveTimer=null;editingDraft=null;composerState=null;savedKey=null;saveConflict=false;kindMemory={};assistMemo=assistAnswer='';assistUsed=false;rewriteOf=null;composerEpoch++;chain=[''];chainCoop=[]}
function composerDirty(){const f=composerForm();if(tab!=='write'||!f?.dataset)return false;try{return composerKey(readComposer(f))!==savedKey}catch{return true}}
function leaveComposer(){if(tab==='payroll'){const ok=payLeave()&&orgMayLeave();if(ok)payDirty=false;return ok}if(tab!=='write')return orgMayLeave();if(busy||saveFlight){say('저장을 마친 뒤 이동해 주세요.');return false}return !composerDirty()||confirm('아직 저장되지 않은 변경 내용이 있습니다. 저장하지 않고 이동하시겠습니까?')}
function beginComposer(){const f=composerForm();if(f?.dataset&&savedKey===null){try{savedKey=composerKey(readComposer(f))}catch{}}}
async function persistComposer(v,force=false){
 const key=composerKey(v);
 if(editingDraft&&key===savedKey)return editingDraft;
 if(!force&&!editingDraft&&!v.title.trim()&&!v.body.trim()&&!v.approvers.length&&!v.template&&!v.metricLinks?.length){savedKey=key;saveStatus('자동저장 대기 · 작성 후 서버에 저장됩니다');return null}
 const epoch=composerEpoch;saveStatus('저장 중…');
 const r=await api({...composerPayload(v),action:editingDraft?'update_draft':'create_draft',...(editingDraft?{id:editingDraft.id,version:editingDraft.version}:{})});
 if(epoch!==composerEpoch)throw Error('작성 화면이 변경되었습니다.');
 const fresh=!editingDraft;editingDraft=r.draft||{...v,id:r.id,version:r.version};if(fresh)globalThis.pageMark?.();data.drafts=[editingDraft,...(data.drafts||[]).filter(d=>d.id!==editingDraft.id)];if(v.metricLinks)await metricLinkSync(editingDraft.id,v.metricLinks);savedKey=key;composerState=v;saveConflict=false;
 saveStatus('서버 저장 완료 · '+new Date().toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'}));
 return editingDraft;
}
function scheduleComposer(){clearTimeout(saveTimer);if(tab!=='write'||busy||saveConflict)return;if(!composerDirty())return;saveStatus('저장 대기 중…');saveTimer=setTimeout(autoSaveComposer,1600)}
async function autoSaveComposer(){if(tab!=='write'||busy||saveConflict)return;if(saveFlight){scheduleComposer();return}const f=composerForm();if(!f?.dataset||!composerDirty())return;
 try{const v=readComposer(f);if(new Set(v.approvers).size!==v.approvers.length){saveStatus('중복 결재자를 확인해 주세요.');return}
 saveFlight=persistComposer(v);await saveFlight;
 }catch(e){saveConflict=e.status===409;saveStatus('자동저장 실패 · '+e.message+' (내용은 편집기에 유지됩니다)');return}
 finally{saveFlight=null}
 if(composerDirty())scheduleComposer();
}
window.addEventListener?.('beforeunload',e=>{if(saveFlight||composerDirty()){e.preventDefault();e.returnValue=''}});
document.addEventListener('input',e=>{if(e.target.closest?.('form[data-action="compose_document"]'))scheduleComposer()});
document.addEventListener('change',e=>{if(e.target.closest?.('form[data-action="compose_document"]')&&!e.target.matches('[data-attachment-input],[data-hwpx-import]'))scheduleComposer()});

function readComposer(f){
 if(!DawithEditor.sync(f))throw Error('본문은 20,000자 이하로 작성해 주세요.');
 const v=Object.fromEntries(new FormData(f)),extra={...(orgModuleOn('performance')?{metricLinks:metricLinkRead(f)}:{}),shares:sharePicked(f)};const template=activeTemplate();
 if(template)return {kind:template.kind,title:v.title,body:v.body,approvers:template.approvers,template,fieldValues:Object.fromEntries([...f.querySelectorAll('[data-field-value]')].map(field=>[field.dataset.fieldValue,field.value])),...extra};
 const body=joinKindBody(v.kind,readKindInputs(f),v.body);
 if(body.length>20000)throw Error('입력 항목을 더한 본문이 20,000자를 넘습니다. 본문을 줄여 주세요.');
 return {kind:v.kind,title:v.title,body,approvers:chain.filter(Boolean),cooperators:coopNow().filter(id=>id!==chain.filter(Boolean).at(-1)),...extra};
}
function renderComposer(box){
 const v=composerState||editingDraft||{kind:'일반 기안',title:'',body:''};
 const template=v.template,form=template?{values:{},body:v.body}:splitKindBody(v.kind,v.body);
 const eligible=approverCandidates();
 const live=template&&(data.adminSettings?.templates||[]).find(t=>t.id===template.id&&t.version===template.version&&adminTemplateUsable(t));
 const stale=template&&!live;
 const route=template?'<ol aria-label="지정된 결재선">'+adminTemplateChain(template).map(id=>'<li>'+esc(memberLabel(id))+'</li>').join('')+'</ol><p class="muted">이 양식의 결재자는 기관에서 정했습니다. 바꾸려면 기관 관리자에게 말하세요.</p>':
 linePicker()+'<div id="chain">'+chain.map((id,i)=>'<div class="approver"><select aria-label="결재자 '+(i+1)+'" data-approver="'+i+'"><option value="">직원 선택</option>'+eligible.map(m=>'<option value="'+esc(m.user_id)+'" '+(id===m.user_id?'selected':'')+'>'+esc(memberLabel(m.user_id))+(m.user_id===data.user.id?' (본인 전결)':'')+'</option>').join('')+'</select>'+(i<chain.length-1?coopCheck('data-coop="'+i+'"',chainCoop.includes(id)):'')+(i?'<button type="button" data-remove="'+i+'">삭제</button>':'')+'</div>').join('')+'</div><button type="button" data-add>결재자 추가</button>'+(chain.length>1?coopHelp:'')+lineSaver();
 box.innerHTML='<div class="home-top"><h1>'+(editingDraft?'이어 쓰기':'문서 쓰기')+'</h1></div><div class="panel composer-panel"><div class="composer-save-status" data-composer-status role="status">'+(editingDraft?'서버에 저장된 문서':'쓰는 동안 자동으로 저장됩니다')+'</div>'+
 (stale?'<p class="notice">양식이 수정되었거나 작성 권한이 변경되었습니다. 작성 내용을 열람·저장할 수 있지만 결재를 요청할 수 없습니다. 새 양식으로 다시 기안해 주세요.</p>':'')+
  (!editingDraft&&!composerState&&data.drafts?.length?'<p class="notice">쓰다 만 문서가 '+data.drafts.length+'건 있습니다. <button type="button" class="doc-link" data-edit-draft="'+esc(data.drafts[0].id)+'">'+esc(data.drafts[0].title||'제목 없는 문서')+' 이어 쓰기</button></p>':'')+
  '<form data-action="compose_document">'+
 (template?'<p><strong>'+esc(template.name)+'</strong> · '+esc(template.kind)+' · 양식 버전 '+esc(template.version)+'</p>':kindPicker(v.kind))+
 '<label for="title">문서 제목</label><input id="title" name="title" maxlength="150" required value="'+esc(v.title)+'" placeholder="문서 제목을 입력하세요">'+(template?renderTemplateInputs(template,v.fieldValues||{}):'<div class="form-grid kind-fields" data-kind-fields>'+kindInputs(v.kind,form.values)+'</div>')+
 '<div class="row"><label>본문</label><div class="actions">'+(template||!kindExamples[v.kind]?'':exampleButton())+'<label class="attachment-picker">한글 문서(HWPX) 불러오기<input type="file" data-hwpx-import accept=".hwpx,.hwp"></label></div></div>'+(template?'':assistPanel(v.kind))+DawithEditor.field(form.body,v.kind)+
 (!orgModuleOn('performance')?'':'<details class="work-details link-details"'+(['업무일지','사업 결과보고'].includes(v.kind)||v.metricLinks?.length?' open':'')+'><summary>이 문서의 실적을 사업 실적에 더하기</summary>'+metricLinkEditor(v.metricLinks||[])+'</details>')+'<div class="attachment-section"><div class="row"><h3>붙임서류</h3><label class="attachment-picker">파일 추가<input type="file" data-attachment-input multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.docx,.xlsx,.hwp,.hwpx"></label></div><p class="muted">최대 10개, 파일당 5MB까지. 큰 사진은 저절로 줄입니다. 영수증 사진이나 스캔 PDF도 올릴 수 있습니다. 결재를 요청하기 전에는 나만 볼 수 있습니다.</p><div data-attachment-list data-scope="draft">'+(editingDraft?'첨부 목록을 불러오는 중…':'첨부파일 없음')+'</div></div><label>결재할 사람 (위에서부터 차례로)</label>'+
 (!template&&!eligible.length?'<p class="muted">결재자가 아직 없습니다. 문서를 임시저장한 후 직원 초대와 수락을 완료하면 결재를 요청할 수 있습니다.</p><button type="button" data-tab="members">직원·결재자 확인</button>'+(data.role==='admin'?'<p class="muted">혼자 쓰는 기관이면 기관장과 본인 전결을 정해 바로 결재를 마칠 수 있습니다.</p><button type="button" data-tab="settings" data-org-start="approval">결재 설정 열기</button>':''):'')+route+(eligible.length?sharePicker(v.shares||[]):'')+
 '<div class="actions"><button type="button" data-preview-draft>문서 미리보기</button><button type="button" data-save-draft>임시저장</button><button class="primary" type="submit"'+(stale||(!template&&!eligible.length)?' disabled':'')+'>결재 요청</button></div></form></div>';
 const custom=renderAdminTemplateSubmit();if(custom)(box.querySelector('.home-top')||box).insertAdjacentHTML(box.querySelector('.home-top')?'afterend':'afterbegin',custom);
 beginComposer();if(editingDraft)refreshAttachments(editingDraft.id,true);if(editingDraft&&!v.metricLinks&&orgModuleOn('performance'))void restoreMetricLinks(editingDraft.id);
}
// 저장된 실적 연결을 불러온 직후의 화면은 '변경 없음' 상태다.
async function restoreMetricLinks(id){const f=composerForm(),clean=!composerDirty();try{await metricLinkRestore(f,id);if(clean&&f.isConnected&&editingDraft?.id===id)savedKey=composerKey(readComposer(f))}catch(e){say(e.message)}}
async function importHwpx(input){
 const file=input.files[0],f=composerForm();input.value='';if(!file||busy)return;
 if(file.size>20*1024*1024){say('20MB 이하 파일만 불러올 수 있습니다.');return}
 try{
  const {html,warnings}=await HwpxLite.toHtml(await file.arrayBuffer());if(composerForm()!==f)return;
  if(!confirm('지금 쓰던 본문을 불러온 문서 내용으로 바꿀까요?'))return;
  const v=readComposer(f),values=v.template?{}:splitKindBody(v.kind,v.body).values;composerState={...v,title:v.title||file.name.replace(/\.hwpx$/i,'').slice(0,150),body:joinKindBody(v.kind,values,'DWDOC1:'+html)};render();scheduleComposer();
  say(['본문을 불러왔습니다. 표와 줄바꿈을 확인해 주세요.',...warnings].join('\n'));
 }catch(e){say(e.message)}
}
async function exportHwpx(d){
 try{
  const files=[...main.querySelectorAll('[data-attachment-list] a')].map(a=>a.textContent);
  const bytes=await HwpxLite.fromDocument({title:d.title,kind:d.kind,orgName:data.organization.name,registrationNumber:d.registration_number?docNo(d.registration_number):'',authorName:name(d.author_id),createdAt:date(d.created_at).replace(/\u00a0/g,' '),statusLabel:statusText(d),approvers:approvalSteps(d).map(({id,by,final,state,coop},i)=>({name:name(id)+(coop?' (협조)':''),state:state==='skipped'?'전결로 생략':final?'전결':i<d.step?(by?'대결 '+name(by):'승인'):d.status==='pending'&&i===d.step?'대기':d.status==='rejected'&&i===d.step?'반려':'미처리'})),bodyHtml:DawithEditor.bodyHtml(letterBody(d)),attachments:files});
  HwpxLite.download(bytes,((d.registration_number?docNo(d.registration_number)+' ':'')+d.title).replace(/\u00a0/g,' ').replace(/[\\/:*?"<>|]/g,'_')+'.hwpx');
 }catch(e){say('한글 파일을 만들지 못했습니다. '+e.message)}
}
document.addEventListener('change',e=>{if(e.target.matches?.('[data-hwpx-import]'))importHwpx(e.target)});
function startTemplate(id){
 if(!leaveComposer())return;
 const t=(data.adminSettings?.templates||[]).find(x=>x.id===id&&adminTemplateUsable(x));
 if(!t){say('작성 가능한 양식을 찾을 수 없습니다.');return}
 resetComposer();const {id:templateId,name:templateName,kind,version,fields,allowedRoles,departmentId,approvers}=t;
 const template={id:templateId,name:templateName,version,kind,fields,allowedRoles,departmentId,approvers};
 composerState={kind,title:t.title,body:t.body,approvers,template,fieldValues:Object.fromEntries((fields||[]).map(f=>[f.id,'']))};
 chain=[...approvers];chainCoop=[];tab='write';selected='';render();
 // The selected default values are an intentional new draft. Start autosave
 // immediately so a reload or attachment action cannot lose the selected form.
 savedKey=null;scheduleComposer();
}
const kindHints={'일반 기안':'내부 결재를 받을 때','업무 협조':'다른 부서에 부탁할 때','사업 계획서':'사업을 시작하기 전에','사업 결과보고':'사업을 마친 뒤에','업무일지':'하루 업무를 남길 때','회의록':'회의 내용을 남길 때','공문':'기관 밖으로 보낼 때'};
function kindPicker(current){
 const erp=[[orgModuleOn('budget'),'budget','지출 품의'],[orgModuleOn('hr'),'hr','휴가·초과근무']].filter(x=>x[0]);
 return '<fieldset class="kind-picker"><legend>문서 종류</legend><div>'+visibleKinds(current).map(k=>'<label><input type="radio" name="kind" value="'+esc(k)+'"'+(k===current?' checked':'')+'><span><strong>'+esc(k)+'</strong><small>'+esc(kindHints[k]||'')+'</small></span></label>').join('')+'</div></fieldset>'+
 (erp.length?'<p class="kind-erp">금액이나 시간이 걸린 문서는 여기서 씁니다. '+erp.map(([,to,label])=>'<button type="button" data-tab="'+to+'">'+label+'</button>').join('')+'</p>':'');
}
document.addEventListener('change',e=>{
 const f=e.target.form;if(e.target.name!=='kind'||f?.dataset?.action!=='compose_document')return;
 const box=f.querySelector('[data-kind-fields]');if(!box)return;
 // 화면을 다시 그려도 남도록 폼이 아니라 여기에 둔다. 새 종류에 없는 항목은 저장되지 않으므로 알려 준다.
 const now=readKindInputs(f),next=new Set((kindFields[e.target.value]||[]).map(x=>x[0])),left=Object.keys(now).filter(k=>now[k].trim()&&!next.has(k));
 kindMemory={...kindMemory,...now};box.innerHTML=kindInputs(e.target.value,kindMemory);
 if(left.length)say(e.target.value+' 서식에 없는 항목('+left.join(', ')+')은 저장되지 않습니다. 이 화면에서 원래 종류로 되돌리면 다시 나옵니다.');
});
function composerPreviewBody(v){
 if(!v.template?.fields?.length)return v.body;
 const content=v.body.startsWith('DWDOC1:')?v.body.slice(7):esc(v.body).replace(/\r?\n/g,'<br>');
 return 'DWDOC1:<h3>양식 입력 항목</h3><table><tbody>'+v.template.fields.map(f=>'<tr><th>'+esc(f.label)+'</th><td>'+esc(v.fieldValues[f.id]||'—').replace(/\r?\n/g,'<br>')+'</td></tr>').join('')+'</tbody></table>'+content;
}

function draftList(){const drafts=data.drafts||[];return '<div class="panel"><h3>내 임시저장 문서 ('+drafts.length+')</h3><ul class="list">'+(drafts.length?drafts.map(d=>'<li class="row"><button class="doc" data-edit-draft="'+esc(d.id)+'"><strong>'+esc(d.title||'제목 없음')+'</strong><div class="muted">'+esc(d.template?.name||d.kind)+' · '+date(d.updated_at)+'</div></button><button data-delete-draft="'+esc(d.id)+'" aria-label="임시 문서 삭제">삭제</button></li>').join(''):'<li class="muted">임시저장한 문서가 없습니다.</li>')+'</ul></div>'}
function previewComposer(f){try{const v=readComposer(f);const dialog=document.createElement('dialog');dialog.className='document-preview';dialog.innerHTML='<div class="row no-print"><h3>문서 미리보기</h3><div class="actions"><button type="button" data-print-doc>인쇄 / PDF</button><button type="button" data-close-preview>닫기</button></div></div>'+documentSheet({...v,body:composerPreviewBody(v),id:editingDraft?.id});document.body.appendChild(dialog);dialog.addEventListener('click',e=>{if(e.target.closest('[data-close-preview]'))dialog.close();if(e.target.closest('[data-print-doc]'))printDawithDocument()});dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();const from=main.querySelector('[data-attachment-list]'),print=dialog.querySelector('[data-attachment-print]');if(print)print.textContent=from?.querySelectorAll('a').length?[...from.querySelectorAll('a')].map(x=>x.textContent).join(' · '):'없음'}catch(e){say(e.message)}}
async function saveComposer(f,submit){if(busy)return;clearTimeout(saveTimer);let v;try{v=readComposer(f);if(new Set(v.approvers).size!==v.approvers.length)throw Error('결재자를 중복 지정할 수 없습니다.');if(submit&&(!v.title.trim()||(!v.body.trim()&&!v.template?.fields?.length)||!v.approvers.length||!v.template&&v.approvers.length!==chain.length))throw Error('제목, 본문 및 결재자를 입력해 주세요.');if(submit&&v.template?.fields.some(field=>field.required&&!v.fieldValues[field.id]?.trim()))throw Error('양식의 필수 항목을 입력해 주세요.')}catch(e){say(e.message);return}
 if(submit&&exampleLeft(v)&&!confirm('아직 바꾸지 않은 ○ 표시가 남아 있습니다. 그대로 결재를 요청할까요?'))return;
 busy=true;const buttons=[...main.querySelectorAll('button')].filter(b=>!b.disabled);buttons.forEach(b=>b.disabled=true);const inputs=[...f.querySelectorAll('input,select,textarea')].filter(e=>!e.disabled);inputs.forEach(e=>e.disabled=true);const editor=f.querySelector('.doc-edit-area');editor?.setAttribute('contenteditable','false');
 try{
 if(saveFlight)await saveFlight;await persistComposer(v,true);
 if(submit){const result=await api({action:'submit_draft',id:editingDraft.id,version:editingDraft.version});rewriteDone(result.id,'document');const shared=await shareAfterSubmit(result.id,v.shares);resetComposer();tab='docs';selected=result.id;await load();if(shared)say(sentWords(result.id));void openDocument(result.id,true)}
 else{say('임시저장되었습니다. 계속 작성할 수 있습니다.');await refreshAttachments(editingDraft.id,true)}
 }catch(e){saveStatus('저장 실패 · '+e.message);say((editingDraft?'최근 저장본이 유지됩니다. ':'')+e.message)}
 finally{busy=false;buttons.forEach(b=>b.disabled=false);inputs.forEach(e=>e.disabled=false);editor?.setAttribute('contenteditable','true')}
}
function attachmentUrl(action,doc,id='',filename=''){const q=new URLSearchParams({org,attachment:action,document:doc});if(id)q.set('id',id);if(filename)q.set('filename',filename);return '/api/office?'+q}
async function attachmentRequest(action,doc,id='',file=null){const opts=action==='upload'?{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file}:action==='delete'?{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}:{};const r=await fetch(attachmentUrl(action,doc,id,file?.name||''),opts);const j=await r.json();if(!r.ok)throw Object.assign(Error(j.error||'첨부 처리에 실패했습니다.'),{status:r.status});return j}
async function refreshAttachments(doc,draft=false){const target=main.querySelector('[data-attachment-list]');if(!target?.dataset)return;try{const j=await attachmentRequest('list',doc);if(!target.isConnected)return;const list=j.attachments||[];target.innerHTML=list.length?attachItems(list,doc,draft?'data-remove-attachment':data.role==='admin'&&main.querySelector('[data-late-input]')?'data-late-remove':''):'첨부파일 없음';const printable=main.querySelector('[data-attachment-print]');if(printable)printable.textContent=list.length?list.map(a=>a.filename).join(' · '):'없음'}catch(e){if(target.isConnected)target.textContent=e.message}}
async function uploadAttachments(input){if(busy)return;const picked=[...input.files];if(!picked.length)return;clearTimeout(saveTimer);busy=true;input.disabled=true;const epoch=composerEpoch;try{const files=await attachReady(picked);if(saveFlight)await saveFlight;const f=composerForm();await persistComposer(readComposer(f),true);for(const file of files)await attachmentRequest('upload',editingDraft.id,'',file);say('첨부파일을 저장했습니다.')}catch(e){say(e.message)}finally{if(epoch===composerEpoch&&editingDraft)await refreshAttachments(editingDraft.id,true);busy=false;input.disabled=false;input.value='';if(composerDirty())scheduleComposer()}}
async function removeAttachment(id){if(busy||!editingDraft||!confirm('이 첨부파일을 삭제하시겠습니까?'))return;busy=true;try{await attachmentRequest('delete',editingDraft.id,id);await refreshAttachments(editingDraft.id,true);say('첨부파일을 삭제했습니다.')}catch(e){say(e.message)}finally{busy=false;if(composerDirty())scheduleComposer()}}
function attachmentDetail(d){return '<section><h3>붙임서류</h3><div data-attachment-list>첨부 목록을 불러오는 중…</div>'+(d.basis_doc?'<p class="muted">바탕이 된 품의서에 붙은 영수증도 확인하세요. '+btn('품의서 열기','doc',d.basis_doc)+'</p>':'')+lateFiles(d)+'</section>'}
document.addEventListener('change',e=>{if(e.target.matches?.('[data-attachment-input]'))uploadAttachments(e.target)});
async function deleteDraft(id){const d=(data.drafts||[]).find(x=>x.id===id);if(!d||!confirm('이 임시 문서를 삭제하시겠습니까?'))return;await action({action:'delete_draft',id:d.id,version:d.version})}
function documentHistory(d){const rows=d.history||[];return '<details class="doc-history"><summary>결재 처리 이력 '+rows.length+'건</summary><ul class="list">'+(rows.length?rows.map(h=>'<li><div class="row"><strong>'+esc({'문서 상신':'결재 요청','상신 회수':'회수',...(isCoop(d,h.actor_id)?{'결재 승인':'협조'}:{})}[h.action]||h.action)+'</strong><small>'+esc(date(h.created_at))+'</small></div><div class="muted">'+esc(name(h.actor_id))+'</div>'+(h.detail?'<p class="history-note">'+esc(h.detail)+'</p>':'')+'</li>').join(''):'<li class="muted">표시할 처리 이력이 없습니다.</li>')+'</ul></details>'}
// '고쳐서 다시 올리기'로 올린 문서만 이 기기에 이어 적는다. 비슷한 문서를 보고 짐작하지 않는다.
let rewriteOf=null;
const rewriteKey=()=>'bokjion-again:'+org+':'+data.user.id;
function rewriteMap(){try{return JSON.parse(localStorage.getItem(rewriteKey()))||{}}catch{return {}}}
function rewriteDone(id,type){
 if(!rewriteOf||rewriteOf.type!==type)return;
 // 홈에 나오는 동안만 쓰므로 최근 50건이면 넉넉하다.
 try{localStorage.setItem(rewriteKey(),JSON.stringify(Object.fromEntries([...Object.entries(rewriteMap()),[rewriteOf.id,id]].slice(-50))))}catch{}
 rewriteOf=null;
}
function resubmitted(d){
 const next=rewriteMap()[d.id],docs=data.documents||[];if(next)return docs.find(x=>x.id===next)?.status!=='withdrawn';
 // 근태는 다른 기기나 메뉴에서 다시 올리기도 한다. 같은 종류를 같은 날이나 겹치는 시간으로 나중에 올렸을 때만 고친 것으로 본다.
 const hr=data.modules?.hr||[],was=hr.filter(x=>x.doc_id===d.id);
 return hr.some(x=>was.some(w=>x.type===w.type&&x.user_id===w.user_id&&(x.work_date===w.work_date||x.start<w.end&&x.end>w.start))&&docs.some(y=>y.id===x.doc_id&&y.status!=='withdrawn'&&y.created_at>d.updated_at));
}
// 반려된 문서를 올린 사람이 다음에 할 일.
function rejectedHelp(d){
 const hrRow=(data.modules?.hr||[]).find(x=>x.doc_id===d.id);
 const why=approvalSteps(d).find(s=>s.state==='rejected'),again=kinds.includes(d.kind)?'<button class="primary" data-copy-doc="'+esc(d.id)+'">고쳐서 다시 올리기</button>':d.kind==='지출 품의'&&orgModuleOn('budget')?'<button class="primary" data-expense-again="'+esc(d.id)+'">고쳐서 다시 올리기</button>':d.kind==='공문 접수'?'<button class="primary" data-letter-again="'+esc(d.id)+'">고쳐서 다시 접수하기</button>':hrRow&&orgModuleOn('hr')?'<button class="primary" data-help-hr="'+esc(hrRow.type)+'" data-again="'+esc(d.id)+'">고쳐서 다시 신청</button>':'';
 return '<section class="doc-again"><h2>'+(resubmitted(d)?'고친 문서를 이미 올렸습니다':'고쳐서 다시 올려 주세요')+'</h2><p>'+(why?.note?esc(name(why.by||why.id))+'님의 의견: '+esc(why.note):'의견이 없으면 결재한 분에게 고칠 점을 물어보세요.')+'</p>'+(again?'<div class="actions">'+again+'</div>':'')+'</section>';
}
// 결재 화면: 왼쪽은 종이, 오른쪽은 결재할 일. 휴대전화에서는 승인·반려가 화면 아래에 머문다.
function documentView(d){
 const active=canDecide(d),acting=isActing(d),withdraw=d.status==='pending'&&d.author_id===data.user.id&&d.step===0;
 const words={approved:'승인',waiting:'결재 대기',rejected:'반려',skipped:'전결로 생략',none:'차례 전'};
 const line=(state,who,what,at,note)=>'<li class="'+state+'"><strong>'+esc(who)+'</strong><span>'+esc(what)+(at?' · '+date(at):'')+'</span>'+(note?'<q>'+esc(note)+'</q>':'')+'</li>';
 return '<div class="doc-view"><div class="doc-view-top"><button data-back>← 목록</button><div class="actions"><button data-print-doc>인쇄·PDF</button>'+(certificateNames.includes(d.kind)?'':'<button data-hwpx-doc>HWPX 저장(시험)</button>')+(d.author_id===data.user.id&&kinds.includes(d.kind)&&d.status!=='rejected'?'<button data-copy-doc="'+esc(d.id)+'">문서 복사</button>':'')+'</div></div>'+
 '<div class="doc-view-paper"><div class="doc-view-name"><h1>'+esc(d.title)+'</h1><span class="status '+d.status+'">'+statusText(d)+'</span></div>'+(d.status==='rejected'&&d.author_id===data.user.id?rejectedHelp(d):'')+relatedModule(d)+documentSheet(d)+'</div>'+
 '<aside class="doc-side" aria-label="결재">'+
 (active?'<section class="doc-decide"><h2>'+(acting?esc(name(d.approvers[d.step]))+'님을 대신해 결재합니다':isCoop(d,d.approvers[d.step])?'협조를 부탁받았습니다':'내가 결재할 차례입니다')+'</h2>'+(actsTwice(d)?'<p class="notice">나는 이 문서의 다른 단계 결재자이기도 합니다. 전결권이 있어 대신 승인할 수 있습니다.</p>':'')+'<label for="note">결재 의견 <small>반려할 때는 꼭 적어 주세요</small></label><textarea id="note" maxlength="1000" rows="2"></textarea><div class="actions"><button class="primary" data-decision="approve">'+(isCoop(d,d.approvers[d.step])?'협조':'승인')+'</button><button class="danger" data-decision="reject">반려</button>'+(canFinalize(d)?'<button data-decision="final">전결로 끝내기</button>':'')+'</div></section>':'')+
 '<section><h3>결재선</h3><ol class="doc-steps">'+line('approved',memberLabel(d.author_id),'기안',submittedAt(d))+approvalSteps(d).map((s,i)=>line(s.state,memberLabel(s.id),(s.coop?{...words,approved:'협조함',waiting:'협조 대기'}:words)[s.state]+(s.by?' (대결 '+name(s.by)+')':s.final?' (전결)':isOwnFinal(d,i)&&s.state!=='skipped'?' (전결)':''),s.state==='skipped'?'':s.at,s.note)).join('')+'</ol>'+(withdraw?'<button data-decision="withdraw">회수 (결재 요청 취소)</button>':'')+'</section>'+
 letterPanel(d)+attachmentDetail(d)+metricLinkDetail(d)+shareDetail(d)+'<section>'+documentHistory(d)+'</section></aside></div>';
}
function documentClick(b){const d=b.dataset,f=main.querySelector('form[data-action="compose_document"]');if(d.startTemplate){startTemplate(d.startTemplate);return true}if(d.copyDoc){const source=lookupDoc(d.copyDoc);if(!source||source.author_id!==data.user.id||!kinds.includes(source.kind)||!leaveComposer())return true;resetComposer();const allowed=new Set(approverCandidates().map(m=>m.user_id));if(source.status==='rejected')rewriteOf={id:source.id,type:'document'};chain=source.approvers.filter(id=>allowed.has(id));chainCoop=[...(source.cooperators||[])];if(!chain.length)chain=[''];composerState={kind:source.kind,title:source.status==='rejected'?source.title:source.title.slice(0,144)+' (복사)',body:source.body,approvers:chain.filter(Boolean)};savedKey=composerKey({kind:'일반 기안',title:'',body:'',approvers:[]});tab='write';selected='';render();scheduleComposer();say('문서 내용을 새 기안으로 복사했습니다. 결재선과 붙임서류를 다시 확인해 주세요.');return true}if(d.editDraft){if(!leaveComposer())return true;resetComposer();editingDraft=(data.drafts||[]).find(x=>x.id===d.editDraft);if(!editingDraft)return true;composerState=null;chain=editingDraft.approvers.length?[...editingDraft.approvers]:[''];chainCoop=[...(editingDraft.cooperators||[])];tab='write';selected='';render();return true}
 if(d.removeAttachment){removeAttachment(d.removeAttachment);return true}
 if(d.deleteDraft){deleteDraft(d.deleteDraft);return true}
 if('saveDraft'in d){saveComposer(f,false);return true}
 if('previewDraft'in d){previewComposer(f);return true}
 if('hwpxDoc'in d){void exportHwpx(lookupDoc(selected));return true}
 if('printDoc'in d){printDawithDocument();return true}
 if(f&&('add'in d||'remove'in d)){try{composerState=readComposer(f);if('add'in d&&chain.length<8)chain.push('');if('remove'in d)chain.splice(+d.remove,1);render();scheduleComposer()}catch(e){say(e.message)}return true}
 return false;
}
