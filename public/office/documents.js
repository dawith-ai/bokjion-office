let editingDraft=null,composerState=null,saveTimer=null,saveFlight=null,savedKey=null,saveConflict=false,composerEpoch=0;
const composerForm=()=>main.querySelector('form[data-action="compose_document"]');
function composerKey(v){return JSON.stringify([v.kind,v.title,v.body,v.approvers,v.template?.id||null,v.template?.version||null,v.fieldValues||null,v.metricLinks||[]])}
function activeTemplate(){return composerState?.template||editingDraft?.template||null}
function composerPayload(v){const {template,fieldValues,metricLinks,shares,...fields}=v;return template?{...fields,templateId:template.id,templateVersion:template.version,fieldValues}:fields}
function saveStatus(message){const e=main.querySelector('[data-composer-status]');if(e)e.textContent=message}
function resetComposer(){clearTimeout(saveTimer);saveTimer=null;editingDraft=null;composerState=null;savedKey=null;saveConflict=false;composerEpoch++;chain=['']}
function composerDirty(){const f=composerForm();if(tab!=='write'||!f?.dataset)return false;try{return composerKey(readComposer(f))!==savedKey}catch{return true}}
function leaveComposer(){if(tab!=='write')return true;if(busy||saveFlight){say('저장을 마친 뒤 이동해 주세요.');return false}return !composerDirty()||confirm('아직 저장되지 않은 변경 내용이 있습니다. 저장하지 않고 이동하시겠습니까?')}
function beginComposer(){const f=composerForm();if(f?.dataset&&savedKey===null){try{savedKey=composerKey(readComposer(f))}catch{}}}
async function persistComposer(v,force=false){
 const key=composerKey(v);
 if(editingDraft&&key===savedKey)return editingDraft;
 if(!force&&!editingDraft&&!v.title.trim()&&!v.body.trim()&&!v.approvers.length&&!v.template&&!v.metricLinks?.length){savedKey=key;saveStatus('자동저장 대기 · 작성 후 서버에 저장됩니다');return null}
 const epoch=composerEpoch;saveStatus('저장 중…');
 const r=await api({...composerPayload(v),action:editingDraft?'update_draft':'create_draft',...(editingDraft?{id:editingDraft.id,version:editingDraft.version}:{})});
 if(epoch!==composerEpoch)throw Error('작성 화면이 변경되었습니다.');
 editingDraft=r.draft||{...v,id:r.id,version:r.version};data.drafts=[editingDraft,...(data.drafts||[]).filter(d=>d.id!==editingDraft.id)];if(v.metricLinks)await metricLinkSync(editingDraft.id,v.metricLinks);savedKey=key;composerState=v;saveConflict=false;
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
 const v=Object.fromEntries(new FormData(f)),extra={metricLinks:metricLinkRead(f),shares:sharePicked(f)};const template=activeTemplate();
 if(template)return {kind:template.kind,title:v.title,body:v.body,approvers:template.approvers,template,fieldValues:Object.fromEntries([...f.querySelectorAll('[data-field-value]')].map(field=>[field.dataset.fieldValue,field.value])),...extra};
 return {kind:v.kind,title:v.title,body:v.body,approvers:chain.filter(Boolean),...extra};
}
function renderComposer(box){
 const v=composerState||editingDraft||{kind:'일반 기안',title:'',body:''};
 const template=v.template;
 const eligible=data.members.filter(m=>m.user_id!==data.user.id&&canApprove(m));
 const live=template&&(data.adminSettings?.templates||[]).find(t=>t.id===template.id&&t.version===template.version&&adminTemplateUsable(t));
 const stale=template&&!live;
 const route=template?'<ol aria-label="지정된 결재선">'+template.approvers.map(id=>'<li>'+esc(name(id))+'</li>').join('')+'</ol><p class="muted">기관 양식의 결재선은 고정되어 있습니다.</p>':
 '<div id="chain">'+chain.map((id,i)=>'<div class="approver"><select aria-label="결재자 '+(i+1)+'" data-approver="'+i+'"><option value="">직원 선택</option>'+eligible.map(m=>'<option value="'+esc(m.user_id)+'" '+(id===m.user_id?'selected':'')+'>'+esc(m.name)+' · '+roles[m.role]+'</option>').join('')+'</select>'+(i?'<button type="button" data-remove="'+i+'">삭제</button>':'')+'</div>').join('')+'</div><button type="button" data-add>결재자 추가</button>';
 box.innerHTML='<div class="home-top"><h1>'+(editingDraft?'이어 쓰기':'문서 쓰기')+'</h1></div><div class="panel composer-panel"><div class="composer-save-status" data-composer-status role="status">'+(editingDraft?'서버에 저장된 문서':'쓰는 동안 자동으로 저장됩니다')+'</div>'+
 (stale?'<p class="notice">양식이 수정되었거나 작성 권한이 변경되었습니다. 작성 내용을 열람·저장할 수 있지만 상신할 수 없습니다. 새 양식으로 다시 기안해 주세요.</p>':'')+
 '<form data-action="compose_document"><label for="kind">문서 양식</label>'+
 (template?'<p><strong>'+esc(template.name)+'</strong> · '+esc(template.kind)+' · 양식 버전 '+esc(template.version)+'</p>':'<select id="kind" name="kind">'+kinds.map(k=>'<option '+(v.kind===k?'selected':'')+'>'+esc(k)+'</option>').join('')+'</select>')+
 '<label for="title">문서 제목</label><input id="title" name="title" maxlength="150" required value="'+esc(v.title)+'" placeholder="문서 제목을 입력하세요">'+(template?renderTemplateInputs(template,v.fieldValues||{}):'')+
 '<div class="row"><label>본문</label><label class="attachment-picker">한글 문서(HWPX) 불러오기<input type="file" data-hwpx-import accept=".hwpx,.hwp"></label></div>'+DawithEditor.field(v.body,v.kind)+
 '<details class="work-details link-details"'+(['업무일지','사업 결과보고'].includes(v.kind)||v.metricLinks?.length?' open':'')+'><summary>이 문서의 실적을 사업 실적에 더하기</summary>'+metricLinkEditor(v.metricLinks||[])+'</details><div class="attachment-section"><div class="row"><h3>붙임서류</h3><label class="attachment-picker">파일 추가<input type="file" data-attachment-input multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.docx,.xlsx,.hwp,.hwpx"></label></div><p class="muted">최대 10개, 파일당 5MB까지. 영수증 사진이나 스캔 PDF도 올릴 수 있습니다. 결재를 요청하기 전에는 나만 볼 수 있습니다.</p><div data-attachment-list data-scope="draft">'+(editingDraft?'첨부 목록을 불러오는 중…':'첨부파일 없음')+'</div></div><label>결재할 사람 (위에서부터 차례로)</label>'+
 (!template&&!eligible.length?'<p class="muted">결재자가 아직 없습니다. 문서를 임시저장한 후 직원 초대와 수락을 완료하면 상신할 수 있습니다.</p><button type="button" data-tab="members">직원·결재자 확인</button>':'')+route+(eligible.length?sharePicker(v.shares||[]):'')+
 '<div class="actions"><button type="button" data-preview-draft>문서 미리보기</button><button type="button" data-save-draft>임시저장</button><button class="primary" type="submit"'+(stale||(!template&&!eligible.length)?' disabled':'')+'>결재 요청</button></div><p class="muted">지출 품의는 예산·지출에서, 휴가와 초과근무는 근태·초과근무에서 쓰면 금액과 시간이 함께 반영됩니다.</p></form></div>';
 const custom=renderAdminTemplateSubmit();if(custom){box.insertAdjacentHTML('afterbegin',custom);}
 beginComposer();if(editingDraft)refreshAttachments(editingDraft.id,true);if(editingDraft&&!v.metricLinks)void restoreMetricLinks(editingDraft.id);
}
// 저장된 실적 연결을 불러온 직후의 화면은 '변경 없음' 상태다.
async function restoreMetricLinks(id){const f=composerForm(),clean=!composerDirty();try{await metricLinkRestore(f,id);if(clean&&f.isConnected&&editingDraft?.id===id)savedKey=composerKey(readComposer(f))}catch(e){say(e.message)}}
async function importHwpx(input){
 const file=input.files[0],f=composerForm();input.value='';if(!file||busy)return;
 if(file.size>20*1024*1024){say('20MB 이하 파일만 불러올 수 있습니다.');return}
 try{
  const {html,warnings}=await HwpxLite.toHtml(await file.arrayBuffer());if(composerForm()!==f)return;
  if(!confirm('지금 쓰던 본문을 불러온 문서 내용으로 바꿀까요?'))return;
  const v=readComposer(f);composerState={...v,title:v.title||file.name.replace(/\.hwpx$/i,'').slice(0,150),body:'DWDOC1:'+html};render();scheduleComposer();
  say(['본문을 불러왔습니다. 표와 줄바꿈을 확인해 주세요.',...warnings].join('\n'));
 }catch(e){say(e.message)}
}
async function exportHwpx(d){
 try{
  const files=[...main.querySelectorAll('[data-attachment-list] a')].map(a=>a.textContent);
  const bytes=await HwpxLite.fromDocument({title:d.title,kind:d.kind,orgName:data.organization.name,registrationNumber:d.registration_number||'',authorName:name(d.author_id),createdAt:date(d.created_at).replace(/\u00a0/g,' '),statusLabel:statuses[d.status],approvers:d.approvers.map((id,i)=>({name:name(id),state:i<d.step?'승인':d.status==='pending'&&i===d.step?'대기':d.status==='rejected'&&i===d.step?'반려':'미처리'})),bodyHtml:DawithEditor.bodyHtml(d.body),attachments:files});
  HwpxLite.download(bytes,((d.registration_number?d.registration_number+' ':'')+d.title).replace(/[\\/:*?"<>|]/g,'_')+'.hwpx');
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
 chain=[...approvers];tab='write';selected='';render();
 // The selected default values are an intentional new draft. Start autosave
 // immediately so a reload or attachment action cannot lose the selected form.
 savedKey=null;scheduleComposer();
}
function composerPreviewBody(v){
 if(!v.template?.fields?.length)return v.body;
 const content=v.body.startsWith('DWDOC1:')?v.body.slice(7):esc(v.body).replace(/\r?\n/g,'<br>');
 return 'DWDOC1:<h3>양식 입력 항목</h3><table><tbody>'+v.template.fields.map(f=>'<tr><th>'+esc(f.label)+'</th><td>'+esc(v.fieldValues[f.id]||'—').replace(/\r?\n/g,'<br>')+'</td></tr>').join('')+'</tbody></table>'+content;
}

function draftList(){const drafts=data.drafts||[];return '<div class="panel"><h3>내 임시저장 문서 ('+drafts.length+')</h3><ul class="list">'+(drafts.length?drafts.map(d=>'<li class="row"><button class="doc" data-edit-draft="'+esc(d.id)+'"><strong>'+esc(d.title||'제목 없음')+'</strong><div class="muted">'+esc(d.template?.name||d.kind)+' · '+date(d.updated_at)+'</div></button><button data-delete-draft="'+esc(d.id)+'" aria-label="임시 문서 삭제">삭제</button></li>').join(''):'<li class="muted">임시저장한 문서가 없습니다.</li>')+'</ul></div>'}
function documentSheet(d){return '<article class="doc-print-sheet"><h2>'+esc(d.kind)+'</h2><div class="signature-grid">'+(d.approvers||[]).map((id,i)=>'<div><small>'+esc(name(id))+'</small><strong>'+(i<(d.step||0)?'승인':i===d.step&&d.status==='pending'?'대기':'미처리')+'</strong></div>').join('')+'</div><table class="doc-meta"><tr><th>문서번호</th><td>'+esc(d.registration_number||'미등록')+(d.registration_source==='legacy'?' (이전 문서 소급 등록)':'')+'</td></tr><tr><th>제목</th><td>'+esc(d.title||'제목 없음')+'</td></tr><tr><th>기안자</th><td>'+esc(name(d.author_id||data.user.id))+'</td></tr><tr><th>작성일</th><td>'+esc(date(d.created_at||new Date()))+'</td></tr><tr><th>상태</th><td>'+esc(statuses[d.status]||'임시저장 / 미상신')+'</td></tr></table><div class="doc-rendered">'+DawithEditor.bodyHtml(d.body)+'</div>'+(d.id?'<p class="doc-attachment-print">붙임: <span data-attachment-print>확인 중</span></p>':'')+'</article>'}
function previewComposer(f){try{const v=readComposer(f);const dialog=document.createElement('dialog');dialog.className='document-preview';dialog.innerHTML='<div class="row no-print"><h3>문서 미리보기</h3><div class="actions"><button type="button" data-print-doc>인쇄 / PDF</button><button type="button" data-close-preview>닫기</button></div></div>'+documentSheet({...v,body:composerPreviewBody(v),id:editingDraft?.id,created_at:editingDraft?.created_at});document.body.appendChild(dialog);dialog.addEventListener('click',e=>{if(e.target.closest('[data-close-preview]'))dialog.close();if(e.target.closest('[data-print-doc]'))printDawithDocument()});dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();const from=main.querySelector('[data-attachment-list]'),print=dialog.querySelector('[data-attachment-print]');if(print)print.textContent=from?.querySelectorAll('a').length?[...from.querySelectorAll('a')].map(x=>x.textContent).join(' · '):'없음'}catch(e){say(e.message)}}
async function saveComposer(f,submit){if(busy)return;clearTimeout(saveTimer);let v;try{v=readComposer(f);if(new Set(v.approvers).size!==v.approvers.length)throw Error('결재자를 중복 지정할 수 없습니다.');if(submit&&(!v.title.trim()||(!v.body.trim()&&!v.template?.fields?.length)||!v.approvers.length||!v.template&&v.approvers.length!==chain.length))throw Error('제목, 본문 및 결재자를 입력해 주세요.');if(submit&&v.template?.fields.some(field=>field.required&&!v.fieldValues[field.id]?.trim()))throw Error('양식의 필수 항목을 입력해 주세요.')}catch(e){say(e.message);return}
 busy=true;const buttons=[...main.querySelectorAll('button')].filter(b=>!b.disabled);buttons.forEach(b=>b.disabled=true);const inputs=[...f.querySelectorAll('input,select,textarea')].filter(e=>!e.disabled);inputs.forEach(e=>e.disabled=true);const editor=f.querySelector('.doc-edit-area');editor?.setAttribute('contenteditable','false');
 try{
 if(saveFlight)await saveFlight;await persistComposer(v,true);
 if(submit){const result=await api({action:'submit_draft',id:editingDraft.id,version:editingDraft.version});const shared=await shareAfterSubmit(result.id,v.shares);resetComposer();tab='docs';selected=result.id;if(shared)say('결재를 요청했습니다.');await load();void openDocument(result.id,true)}
 else{say('임시저장되었습니다. 계속 작성할 수 있습니다.');await refreshAttachments(editingDraft.id,true)}
 }catch(e){saveStatus('저장 실패 · '+e.message);say((editingDraft?'최근 저장본이 유지됩니다. ':'')+e.message)}
 finally{busy=false;buttons.forEach(b=>b.disabled=false);inputs.forEach(e=>e.disabled=false);editor?.setAttribute('contenteditable','true')}
}
function attachmentUrl(action,doc,id='',filename=''){const q=new URLSearchParams({org,attachment:action,document:doc});if(id)q.set('id',id);if(filename)q.set('filename',filename);return '/api/office?'+q}
async function attachmentRequest(action,doc,id='',file=null){const opts=action==='upload'?{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file}:action==='delete'?{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}:{};const r=await fetch(attachmentUrl(action,doc,id,file?.name||''),opts);const j=await r.json();if(!r.ok)throw Object.assign(Error(j.error||'첨부 처리에 실패했습니다.'),{status:r.status});return j}
async function refreshAttachments(doc,draft=false){const target=main.querySelector('[data-attachment-list]');if(!target?.dataset)return;try{const j=await attachmentRequest('list',doc);if(!target.isConnected)return;const list=j.attachments||[];target.innerHTML=list.length?'<ul class="attachment-list">'+list.map(a=>'<li><a href="'+esc(attachmentUrl('download',doc,a.id))+'" download>'+esc(a.filename)+'</a><small>'+Math.ceil(a.size/1024)+'KB</small>'+(draft?'<button type="button" data-remove-attachment="'+esc(a.id)+'">삭제</button>':'')+'</li>').join('')+'</ul>':'첨부파일 없음';const printable=main.querySelector('[data-attachment-print]');if(printable)printable.textContent=list.length?list.map(a=>a.filename).join(' · '):'없음'}catch(e){if(target.isConnected)target.textContent=e.message}}
async function uploadAttachments(input){if(busy)return;const files=[...input.files];if(!files.length)return;if(files.length>10||files.some(f=>f.size>5242880||f.size===0)){say('파일은 최대 10개, 하나에 5MB까지 올릴 수 있습니다.');input.value='';return}clearTimeout(saveTimer);busy=true;input.disabled=true;const epoch=composerEpoch;try{if(saveFlight)await saveFlight;const f=composerForm();await persistComposer(readComposer(f),true);for(const file of files)await attachmentRequest('upload',editingDraft.id,'',file);say('첨부파일을 저장했습니다.')}catch(e){say(e.message)}finally{if(epoch===composerEpoch&&editingDraft)await refreshAttachments(editingDraft.id,true);busy=false;input.disabled=false;input.value='';if(composerDirty())scheduleComposer()}}
async function removeAttachment(id){if(busy||!editingDraft||!confirm('이 첨부파일을 삭제하시겠습니까?'))return;busy=true;try{await attachmentRequest('delete',editingDraft.id,id);await refreshAttachments(editingDraft.id,true);say('첨부파일을 삭제했습니다.')}catch(e){say(e.message)}finally{busy=false;if(composerDirty())scheduleComposer()}}
function attachmentDetail(d){return '<section class="attachment-section"><h3>붙임서류</h3><div data-attachment-list>첨부 목록을 불러오는 중…</div></section>'}
document.addEventListener('change',e=>{if(e.target.matches?.('[data-attachment-input]'))uploadAttachments(e.target)});
async function deleteDraft(id){const d=(data.drafts||[]).find(x=>x.id===id);if(!d||!confirm('이 임시 문서를 삭제하시겠습니까?'))return;await action({action:'delete_draft',id:d.id,version:d.version})}
function documentHistory(d){const rows=d.history||[];return '<h3>결재 처리 이력</h3><ul class="list">'+(rows.length?rows.map(h=>'<li><div class="row"><strong>'+esc(h.action)+'</strong><small>'+esc(date(h.created_at))+'</small></div><div class="muted">'+esc(name(h.actor_id))+'</div>'+(h.detail?'<p class="history-note">'+esc(h.detail)+'</p>':'')+'</li>').join(''):'<li class="muted">표시할 처리 이력이 없습니다.</li>')+'</ul>'}
function documentClick(b){const d=b.dataset,f=main.querySelector('form[data-action="compose_document"]');if(d.startTemplate){startTemplate(d.startTemplate);return true}if(d.copyDoc){const source=lookupDoc(d.copyDoc);if(!source||source.author_id!==data.user.id||!kinds.includes(source.kind)||!leaveComposer())return true;resetComposer();const allowed=new Set(data.members.filter(m=>canApprove(m)&&m.user_id!==data.user.id).map(m=>m.user_id));chain=source.approvers.filter(id=>allowed.has(id));if(!chain.length)chain=[''];composerState={kind:source.kind,title:source.title.slice(0,144)+' (복사)',body:source.body,approvers:chain.filter(Boolean)};savedKey=composerKey({kind:'일반 기안',title:'',body:'',approvers:[]});tab='write';selected='';render();scheduleComposer();say('문서 내용을 새 기안으로 복사했습니다. 결재선과 붙임서류를 다시 확인해 주세요.');return true}if(d.editDraft){if(!leaveComposer())return true;resetComposer();editingDraft=(data.drafts||[]).find(x=>x.id===d.editDraft);if(!editingDraft)return true;composerState=null;chain=editingDraft.approvers.length?[...editingDraft.approvers]:[''];tab='write';selected='';render();return true}
 if(d.removeAttachment){removeAttachment(d.removeAttachment);return true}
 if(d.deleteDraft){deleteDraft(d.deleteDraft);return true}
 if('saveDraft'in d){saveComposer(f,false);return true}
 if('previewDraft'in d){previewComposer(f);return true}
 if('hwpxDoc'in d){void exportHwpx(lookupDoc(selected));return true}
 if('printDoc'in d){printDawithDocument();return true}
 if(f&&('add'in d||'remove'in d)){try{composerState=readComposer(f);if('add'in d&&chain.length<8)chain.push('');if('remove'in d)chain.splice(+d.remove,1);render();scheduleComposer()}catch(e){say(e.message)}return true}
 return false;
}
