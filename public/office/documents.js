let editingDraft=null,composerState=null,saveTimer=null,saveFlight=null,savedKey=null,saveConflict=false,composerEpoch=0;
const composerForm=()=>main.querySelector('form[data-action="compose_document"]');
function composerKey(v){return JSON.stringify([v.kind,v.title,v.body,v.approvers])}
function saveStatus(message){const e=main.querySelector('[data-composer-status]');if(e)e.textContent=message}
function resetComposer(){clearTimeout(saveTimer);saveTimer=null;editingDraft=null;composerState=null;savedKey=null;saveConflict=false;composerEpoch++;chain=['']}
function composerDirty(){const f=composerForm();if(tab!=='write'||!f?.dataset)return false;try{return composerKey(readComposer(f))!==savedKey}catch{return true}}
function leaveComposer(){if(tab!=='write')return true;if(busy||saveFlight){say('저장을 마친 뒤 이동해 주세요.');return false}return !composerDirty()||confirm('아직 저장되지 않은 변경 내용이 있습니다. 저장하지 않고 이동하시겠습니까?')}
function beginComposer(){const f=composerForm();if(f?.dataset&&savedKey===null){try{savedKey=composerKey(readComposer(f))}catch{}}}
async function persistComposer(v,force=false){
 const key=composerKey(v);
 if(editingDraft&&key===savedKey)return editingDraft;
 if(!force&&!editingDraft&&!v.title.trim()&&!v.body.trim()&&!v.approvers.length){savedKey=key;saveStatus('자동저장 대기 · 작성 후 서버에 저장됩니다');return null}
 const epoch=composerEpoch;saveStatus('저장 중…');
 const r=await api({...v,action:editingDraft?'update_draft':'create_draft',...(editingDraft?{id:editingDraft.id,version:editingDraft.version}:{})});
 if(epoch!==composerEpoch)throw Error('작성 화면이 변경되었습니다.');
 editingDraft=r.draft||{...v,id:r.id,version:r.version};data.drafts=[editingDraft,...(data.drafts||[]).filter(d=>d.id!==editingDraft.id)];savedKey=key;composerState=v;saveConflict=false;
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
document.addEventListener('change',e=>{if(e.target.closest?.('form[data-action="compose_document"]')&&!e.target.matches('[data-attachment-input]'))scheduleComposer()});

function readComposer(f){if(!DawithEditor.sync(f))throw Error('본문은 20,000자 이하로 작성해 주세요.');const v=Object.fromEntries(new FormData(f));return {kind:v.kind,title:v.title,body:v.body,approvers:chain.filter(Boolean)}}
function renderComposer(box){
 const v=composerState||editingDraft||{kind:'일반 기안',title:'',body:''};
 const eligible=data.members.filter(m=>m.user_id!==data.user.id&&m.role!=='staff');
 box.innerHTML='<div class="panel composer-panel"><div class="row"><h2>'+(editingDraft?'임시 문서 수정':'새 문서 작성')+'</h2><button data-tab="docs">문서함</button></div><div class="composer-save-status" data-composer-status role="status">'+(editingDraft?'서버에 저장된 문서':'자동저장 대기 · 작성 후 서버에 저장됩니다')+'</div><form data-action="compose_document"><label for="kind">문서 양식</label><select id="kind" name="kind">'+kinds.map(k=>'<option '+(v.kind===k?'selected':'')+'>'+esc(k)+'</option>').join('')+'</select><label for="title">문서 제목</label><input id="title" name="title" maxlength="150" required value="'+esc(v.title)+'" placeholder="문서 제목을 입력하세요"><label>본문</label>'+DawithEditor.field(v.body,v.kind)+'<div class="attachment-section"><div class="row"><h3>붙임서류</h3><label class="attachment-picker">파일 추가<input type="file" data-attachment-input multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.docx,.xlsx,.hwp,.hwpx"></label></div><p class="muted">최대 3개 · 파일당 500KB. 상신 전에는 작성자만 열람할 수 있습니다.</p><div data-attachment-list data-scope="draft">'+(editingDraft?'첨부 목록을 불러오는 중…':'첨부파일 없음')+'</div></div><label>결재선 (위에서부터 순서대로)</label>'+(!eligible.length?'<p class="muted">결재 권한을 가진 직원이 없습니다. 임시저장은 가능하며, 직원 등록 후 상신할 수 있습니다.</p>':'')+'<div id="chain">'+chain.map((id,i)=>'<div class="approver"><select aria-label="결재자 '+(i+1)+'" data-approver="'+i+'"><option value="">직원 선택</option>'+eligible.map(m=>'<option value="'+esc(m.user_id)+'" '+(id===m.user_id?'selected':'')+'>'+esc(m.name)+' · '+roles[m.role]+'</option>').join('')+'</select>'+(i?'<button type="button" data-remove="'+i+'">삭제</button>':'')+'</div>').join('')+'</div><button type="button" data-add>결재자 추가</button><div class="actions"><button type="button" data-preview-draft>문서 미리보기</button><button type="button" data-save-draft>임시저장</button><button class="primary" type="submit">결재 요청</button></div><p class="muted">예산·지출, 근태와 실적을 자동 반영하는 문서는 해당 업무 메뉴에서 작성하세요.</p></form></div>';
 box.insertAdjacentHTML('beforeend',renderAdminTemplateSubmit());
 beginComposer();if(editingDraft)refreshAttachments(editingDraft.id,true);
}
function draftList(){const drafts=data.drafts||[];return '<div class="panel"><h3>내 임시저장 문서 ('+drafts.length+')</h3><ul class="list">'+(drafts.length?drafts.map(d=>'<li class="row"><button class="doc" data-edit-draft="'+esc(d.id)+'"><strong>'+esc(d.title||'제목 없음')+'</strong><div class="muted">'+esc(d.kind)+' · '+date(d.updated_at)+'</div></button><button data-delete-draft="'+esc(d.id)+'" aria-label="임시 문서 삭제">삭제</button></li>').join(''):'<li class="muted">임시저장한 문서가 없습니다.</li>')+'</ul></div>'}
function documentSheet(d){return '<article class="doc-print-sheet"><h2>'+esc(d.kind)+'</h2><div class="signature-grid">'+(d.approvers||[]).map((id,i)=>'<div><small>'+esc(name(id))+'</small><strong>'+(i<(d.step||0)?'승인':i===d.step&&d.status==='pending'?'대기':'미처리')+'</strong></div>').join('')+'</div><table class="doc-meta"><tr><th>제목</th><td>'+esc(d.title||'제목 없음')+'</td></tr><tr><th>기안자</th><td>'+esc(name(d.author_id||data.user.id))+'</td></tr><tr><th>작성일</th><td>'+esc(date(d.created_at||new Date()))+'</td></tr><tr><th>상태</th><td>'+esc(statuses[d.status]||'임시저장 / 미상신')+'</td></tr></table><div class="doc-rendered">'+DawithEditor.bodyHtml(d.body)+'</div>'+(d.id?'<p class="doc-attachment-print">붙임: <span data-attachment-print>확인 중</span></p>':'')+'</article>'}
function previewComposer(f){try{const v=readComposer(f);const dialog=document.createElement('dialog');dialog.className='document-preview';dialog.innerHTML='<div class="row no-print"><h3>문서 미리보기</h3><div class="actions"><button type="button" data-print-doc>인쇄 / PDF</button><button type="button" data-close-preview>닫기</button></div></div>'+documentSheet({...v,id:editingDraft?.id,created_at:editingDraft?.created_at});document.body.appendChild(dialog);dialog.addEventListener('click',e=>{if(e.target.closest('[data-close-preview]'))dialog.close();if(e.target.closest('[data-print-doc]'))printDawithDocument()});dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();const from=main.querySelector('[data-attachment-list]'),print=dialog.querySelector('[data-attachment-print]');if(print)print.textContent=from?.querySelectorAll('a').length?[...from.querySelectorAll('a')].map(x=>x.textContent).join(' · '):'없음'}catch(e){say(e.message)}}
async function saveComposer(f,submit){if(busy)return;clearTimeout(saveTimer);let v;try{v=readComposer(f);if(new Set(v.approvers).size!==v.approvers.length)throw Error('결재자를 중복 지정할 수 없습니다.');if(submit&&(!v.title.trim()||!v.body.trim()||!v.approvers.length||v.approvers.length!==chain.length))throw Error('제목, 본문 및 결재자를 입력해 주세요.')}catch(e){say(e.message);return}
 busy=true;const buttons=main.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);const inputs=[...f.querySelectorAll('input,select,textarea')];inputs.forEach(e=>e.disabled=true);const editor=f.querySelector('.doc-edit-area');editor?.setAttribute('contenteditable','false');
 try{
 if(saveFlight)await saveFlight;await persistComposer(v,true);
 if(submit){const result=await api({action:'submit_draft',id:editingDraft.id,version:editingDraft.version});resetComposer();tab='docs';selected=result.id;say('결재 요청이 완료되었습니다.');await load()}
 else{say('임시저장되었습니다. 계속 작성할 수 있습니다.');await refreshAttachments(editingDraft.id,true)}
 }catch(e){saveStatus('저장 실패 · '+e.message);say((editingDraft?'최근 저장본이 유지됩니다. ':'')+e.message)}
 finally{busy=false;buttons.forEach(b=>b.disabled=false);inputs.forEach(e=>e.disabled=false);editor?.setAttribute('contenteditable','true')}
}
function attachmentUrl(action,doc,id='',filename=''){const q=new URLSearchParams({org,attachment:action,document:doc});if(id)q.set('id',id);if(filename)q.set('filename',filename);return '/api/office?'+q}
async function attachmentRequest(action,doc,id='',file=null){const opts=action==='upload'?{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file}:action==='delete'?{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}:{};const r=await fetch(attachmentUrl(action,doc,id,file?.name||''),opts);const j=await r.json();if(!r.ok)throw Object.assign(Error(j.error||'첨부 처리에 실패했습니다.'),{status:r.status});return j}
async function refreshAttachments(doc,draft=false){const target=main.querySelector('[data-attachment-list]');if(!target?.dataset)return;try{const j=await attachmentRequest('list',doc);if(!target.isConnected)return;const list=j.attachments||[];target.innerHTML=list.length?'<ul class="attachment-list">'+list.map(a=>'<li><a href="'+esc(attachmentUrl('download',doc,a.id))+'" download>'+esc(a.filename)+'</a><small>'+Math.ceil(a.size/1024)+'KB</small>'+(draft?'<button type="button" data-remove-attachment="'+esc(a.id)+'">삭제</button>':'')+'</li>').join('')+'</ul>':'첨부파일 없음';const printable=main.querySelector('[data-attachment-print]');if(printable)printable.textContent=list.length?list.map(a=>a.filename).join(' · '):'없음'}catch(e){if(target.isConnected)target.textContent=e.message}}
async function uploadAttachments(input){if(busy)return;const files=[...input.files];if(!files.length)return;if(files.length>3||files.some(f=>f.size>512000||f.size===0)){say('파일은 최대 3개, 각 500KB 이하여야 합니다.');input.value='';return}clearTimeout(saveTimer);busy=true;input.disabled=true;const epoch=composerEpoch;try{if(saveFlight)await saveFlight;const f=composerForm();await persistComposer(readComposer(f),true);for(const file of files)await attachmentRequest('upload',editingDraft.id,'',file);say('첨부파일을 저장했습니다.')}catch(e){say(e.message)}finally{if(epoch===composerEpoch&&editingDraft)await refreshAttachments(editingDraft.id,true);busy=false;input.disabled=false;input.value='';if(composerDirty())scheduleComposer()}}
async function removeAttachment(id){if(busy||!editingDraft||!confirm('이 첨부파일을 삭제하시겠습니까?'))return;busy=true;try{await attachmentRequest('delete',editingDraft.id,id);await refreshAttachments(editingDraft.id,true);say('첨부파일을 삭제했습니다.')}catch(e){say(e.message)}finally{busy=false;if(composerDirty())scheduleComposer()}}
function attachmentDetail(d){return '<section class="attachment-section"><h3>붙임서류</h3><div data-attachment-list>첨부 목록을 불러오는 중…</div></section>'}
document.addEventListener('change',e=>{if(e.target.matches?.('[data-attachment-input]'))uploadAttachments(e.target)});
async function deleteDraft(id){const d=(data.drafts||[]).find(x=>x.id===id);if(!d||!confirm('이 임시 문서를 삭제하시겠습니까?'))return;await action({action:'delete_draft',id:d.id,version:d.version})}
function documentClick(b){const d=b.dataset,f=main.querySelector('form[data-action="compose_document"]');if(d.editDraft){if(!leaveComposer())return true;resetComposer();editingDraft=(data.drafts||[]).find(x=>x.id===d.editDraft);if(!editingDraft)return true;composerState=null;chain=editingDraft.approvers.length?[...editingDraft.approvers]:[''];tab='write';selected='';render();return true}
 if(d.removeAttachment){removeAttachment(d.removeAttachment);return true}
 if(d.deleteDraft){deleteDraft(d.deleteDraft);return true}
 if('saveDraft'in d){saveComposer(f,false);return true}
 if('previewDraft'in d){previewComposer(f);return true}
 if('printDoc'in d){printDawithDocument();return true}
 if(f&&('add'in d||'remove'in d)){try{composerState=readComposer(f);if('add'in d&&chain.length<8)chain.push('');if('remove'in d)chain.splice(+d.remove,1);render();scheduleComposer()}catch(e){say(e.message)}return true}
 return false;
}
