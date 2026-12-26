/* 파일 붙이기: 휴대전화 사진 줄이기, 품의·결의·휴가 양식의 증빙, 결재 뒤 증빙, 사진 보기. */
// HEIC를 넣지 않아야 아이폰이 사진을 JPG로 바꿔 준다.
const attachAccept='.pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.docx,.xlsx,.hwp,.hwpx',attachMax=5242880;
const isPhoto=name=>/\.(jpe?g|png|webp)$/i.test(name);
// 서버가 받지 않는 글자(쉼표, 괄호 밖 기호 등)를 밑줄로 바꾼다. 영수증 이름 때문에 막히지 않게 한다.
function attachName(file){
 let s=file.name.normalize('NFC').replace(/[^\p{L}\p{N} ._()\[\]-]/gu,'_').replace(/\.{2,}/g,'.').replace(/^[.\s]+/,'').trim();
 if(!/\.[A-Za-z0-9]+$/.test(s)&&/^image\/(jpeg|png|webp)$/.test(file.type))s=(s||'사진')+'.'+file.type.slice(6).replace('jpeg','jpg');
 const at=s.lastIndexOf('.'),ext=at<0?'':s.slice(at);
 return (at<0?s:s.slice(0,at)).slice(0,140-ext.length)+ext;
}
async function attachReady(files){
 if(files.length>10)throw Error('파일은 최대 10개까지 붙일 수 있습니다.');
 const out=[];
 for(const file of files){
  const name=attachName(file),heic=/\.hei[cf]$/i.test(name);let blob=file,as=name;
  if(!file.size)throw Error(name+': 빈 파일입니다.');
  if(heic||isPhoto(name)&&file.size>1.5e6)try{
   const image=await createImageBitmap(file),scale=Math.min(1,2200/Math.max(image.width,image.height)),canvas=document.createElement('canvas');
   canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);
   const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,canvas.width,canvas.height);c.drawImage(image,0,0,canvas.width,canvas.height);image.close?.();
   const small=await new Promise(done=>canvas.toBlob(done,'image/jpeg',.85));
   if(small&&(heic||small.size<file.size)){blob=small;as=name.replace(/\.[^.]+$/,'.jpg')}
  }catch{if(heic)throw Error(name+': 이 기기에서 열 수 없는 사진 형식(HEIC)입니다. JPG로 저장해 다시 골라 주세요.')}
  if(blob.size>attachMax)throw Error(name+': 파일 하나에 5MB까지 올릴 수 있습니다. 사진은 화면을 캡처해 올리고, PDF는 나눠서 저장해 주세요.');
  out.push(new File([blob],as,{type:blob.type}));
 }
 return out;
}
// remove: 지우기 버튼에 붙일 이름. 결재 뒤에 더한 파일은 문서보다 늦게 생긴다.
function attachItems(list,doc,remove=''){
 const made=lookupDoc(doc)?.created_at;
 return '<ul class="attachment-list">'+list.map(a=>'<li><a href="'+esc(attachmentUrl('download',doc,a.id))+'" download>'+esc(a.filename)+'</a><small>'+Math.ceil(a.size/1024)+'KB'+(made&&a.created_at>made?' · 결재 뒤 추가':'')+'</small>'+(isPhoto(a.filename)?'<button type="button" data-attach-view="'+esc(a.id)+'" data-attach-doc="'+esc(doc)+'" data-attach-name="'+esc(a.filename)+'">보기</button>':'')+(remove&&(remove!=='data-late-remove'||made&&a.created_at>made)?'<button type="button" '+remove+'="'+esc(a.id)+'" aria-label="'+esc(a.filename)+' 삭제">삭제</button>':'')+'</li>').join('')+'</ul>';
}
async function attachView(d){
 const r=await fetch(attachmentUrl('download',d.attachDoc,d.attachView));if(!r.ok){say('사진을 불러오지 못했습니다.');return}
 const ext=d.attachName.split('.').pop().toLowerCase(),url=URL.createObjectURL(new Blob([await r.arrayBuffer()],{type:'image/'+(ext==='jpg'?'jpeg':ext)}));
 const dialog=document.createElement('dialog');dialog.className='document-preview photo-view';
 dialog.innerHTML='<div class="row"><h3>'+esc(d.attachName)+'</h3><button type="button" data-photo-close>닫기</button></div><img src="'+url+'" alt="붙임 사진 '+esc(d.attachName)+'">';
 dialog.addEventListener('click',e=>{if(e.target.closest('[data-photo-close]')||e.target===dialog)dialog.close()});
 dialog.addEventListener('close',()=>{URL.revokeObjectURL(url);dialog.remove()});
 document.body.appendChild(dialog);dialog.showModal();
}

// ---- 품의·결의·휴가 양식 ----
// 문서가 아직 없으므로 본인만 보는 자리에 먼저 올리고, 결재를 요청할 때 서버가 문서로 옮긴다.
const fileBox=(title,hint)=>'<fieldset class="file-box"><legend>'+title+'</legend><p class="muted">'+hint+'</p><label class="attachment-picker">사진·파일 고르기<input type="file" multiple accept="'+attachAccept+'" data-stage-input></label><p class="muted">10개까지. 큰 사진은 저절로 줄입니다.</p><div data-stage-list role="status"></div></fieldset>';
const stageNew=()=>'staged-'+Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
async function stageShow(f){
 const {attachments}=await attachmentRequest('list',f.dataset.stage),box=f.querySelector('[data-stage-list]');
 f.dataset.files=attachments.length;if(box)box.innerHTML=attachments.length?attachItems(attachments,f.dataset.stage,'data-stage-remove'):'';
}
async function stageUpload(input){
 const f=input.form,picked=[...input.files];if(busy||!f||!picked.length)return;
 const box=f.querySelector('[data-stage-list]'),wait=document.createElement('p');busy=true;input.disabled=true;wait.textContent='파일을 올리는 중입니다.';box.append(wait);
 let problem='';
 try{const files=await attachReady(picked);f.dataset.stage||=stageNew();for(const file of files)await attachmentRequest('upload',f.dataset.stage,'',file)}
 catch(e){problem=e.message}
 try{if(f.dataset.stage)await stageShow(f)}catch(e){problem||=e.message}
 wait.remove();busy=false;input.disabled=false;input.value='';say(problem||'파일을 붙였습니다. 아직 올라간 것은 아닙니다. 아래 버튼까지 눌러야 함께 올라갑니다.');
}
async function stageRemove(b){
 const f=b.closest('form');if(busy||!f)return;busy=true;
 try{await attachmentRequest('delete',f.dataset.stage,b.dataset.stageRemove);await stageShow(f);say('파일을 뺐습니다.')}catch(e){say(e.message)}finally{busy=false}
}
const withFiles=(b,f)=>Number(f.dataset?.files)?{...b,files:{stage:f.dataset.stage,count:Number(f.dataset.files)}}:b;

// ---- 결재가 끝난 문서에 증빙 더하기 ----
function lateFiles(d){
 const money=['지출 품의','지출 결의','수입 결의'].includes(d.kind);
 if(d.status!=='approved'||!money&&!['휴가 신청','공문 접수'].includes(d.kind)||!(d.author_id===data.user.id||data.role==='admin'||money&&data.role==='finance'))return '';
 return '<label class="attachment-picker">'+(money?'영수증·증빙 더 붙이기':d.kind==='공문 접수'?'파일 더 붙이기':'증빙 더 붙이기')+'<input type="file" multiple accept="'+attachAccept+'" data-late-input="'+esc(d.id)+'"></label><p class="muted">'+(money?'이체확인증처럼 나중에 받은 서류를 붙입니다. ':d.kind==='공문 접수'?'빠진 붙임이나 처리한 자료를 붙입니다. ':'병명이나 상담 내용이 적힌 서류는 붙이지 말고 결재한 분에게 직접 보여 주세요. ')+'붙인 기록은 이력에 남고, 잘못 붙인 파일은 관리자만 지울 수 있습니다.</p>';
}
async function lateUpload(input){
 const id=input.dataset.lateInput,picked=[...input.files];if(busy||!picked.length)return;
 if(!confirm('파일 '+picked.length+'개를 이 문서에 붙일까요? 붙인 기록이 이력에 남습니다.')){input.value='';return}
 busy=true;input.disabled=true;say('파일을 올리는 중입니다.');let problem='';
 try{for(const file of await attachReady(picked))await attachmentRequest('upload',id,'',file)}catch(e){problem=e.message}
 busy=false;await openDocument(id,true);say(problem||'증빙을 붙였습니다.');
}
async function lateRemove(b){
 const id=main.querySelector('[data-late-input]')?.dataset.lateInput;if(busy||!id||!confirm('이 파일을 지울까요? 되돌릴 수 없고, 지운 기록이 남습니다.'))return;
 busy=true;let problem='';try{await attachmentRequest('delete',id,b.dataset.lateRemove)}catch(e){problem=e.message}
 busy=false;await openDocument(id,true);say(problem||'파일을 지웠습니다.');
}
document.addEventListener('change',e=>{if(e.target.matches?.('[data-stage-input]'))void stageUpload(e.target);if(e.target.matches?.('[data-late-input]'))void lateUpload(e.target)});
document.addEventListener('click',e=>{const b=e.target.closest?.('button');if(!b)return;if('lateRemove'in b.dataset)void lateRemove(b);if('stageRemove'in b.dataset)void stageRemove(b);if('attachView'in b.dataset)void attachView(b.dataset)});
