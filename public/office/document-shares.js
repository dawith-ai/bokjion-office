const {sharePicker,sharePicked,shareAfterSubmit,shareTabLabel,shareDetail,shareOpened,shareClick,shareSubmit}=(()=>{
 const max=30,labels={cc:'참조',view:'공람'};
 const help={cc:'참조: 결재 진행 중에 문서를 함께 봅니다. 결재 권한은 없습니다.',view:'공람: 결재가 끝난 문서를 돌려 보고 확인을 남깁니다.'};
 const candidates=(author,taken=[])=>data.members.filter(m=>m.user_id!==author&&m.role!=='retired'&&!taken.includes(m.user_id));
 const checks=(members,selected=[])=>'<div class="actions">'+members.map(m=>'<label><input type="checkbox" data-share-user value="'+esc(m.user_id)+'"'+(selected.includes(m.user_id)?' checked':'')+'>'+esc(memberLabel(m.user_id))+'</label>').join('')+'</div>';
 // Checkboxes carry no name, so they never enter the composer's FormData or autosave.
 const picked=form=>[...form.querySelectorAll('[data-share-user]:checked')].map(x=>x.value);

 function picker(selected=[]){
  const members=candidates(data.user.id);
  return '<fieldset><legend>참조 (선택)</legend><p class="muted">'+help.cc+' 참조는 결재 요청 시점에 지정됩니다. 최대 '+max+'명.</p>'+(members.length?checks(members,selected):'<p class="muted">참조할 직원이 아직 없습니다.</p>')+'</fieldset>';
 }
 // The document is already submitted here, so a failure must not look like a failed submission.
 async function afterSubmit(id,ids){
  if(!ids?.length)return true;
  try{await api({action:'doc_share_add',id,kind:'cc',userIds:ids});return true}
  catch(e){say('결재 요청은 완료되었지만 참조를 지정하지 못했습니다. 문서 화면에서 다시 지정해 주세요. ('+e.message+')');return false}
 }
 const tabLabel=()=>{const n=data.documentCounts?.shared_unread??data.shares?.unread??0;return '공람·참조'+(n?' (안 읽음 '+n+')':'')};
 function assignKind(d){
  const author=d.author_id===data.user.id;
  if(d.status==='pending'&&author)return 'cc';
  if(d.status==='approved'&&(author||data.role==='admin'||d.approvers.includes(data.user.id)))return 'view';
  return '';
 }
 // shares===null means the list is still loading; the form waits for it so that
 // people who already have the document are not offered again.
 function body(d,shares,error=''){
  let html='<h3>참조·공람</h3>';
  if(error)return html+'<p class="muted" role="alert">'+esc(error)+'</p><button type="button" data-share-retry="'+esc(d.id)+'">다시 불러오기</button>';
  if(!shares)return html+'<p class="muted">참조·공람 목록을 불러오는 중…</p>';
  html+=shares.length?'<div class="table-scroll" tabindex="0" role="region" aria-label="표 가로 스크롤"><table class="ledger"><thead><tr><th scope="col">직원</th><th scope="col">구분</th><th scope="col">지정</th><th scope="col">확인</th></tr></thead><tbody>'+shares.map(s=>'<tr><td>'+esc(name(s.user_id))+'</td><td>'+esc(labels[s.kind]||s.kind)+'</td><td>'+esc(name(s.added_by))+' · '+esc(date(s.created_at))+'</td><td>'+(s.read_at?'확인 '+esc(date(s.read_at)):'미확인')+'</td></tr>').join('')+'</tbody></table></div>':'<p class="muted">지정된 직원이 없습니다.</p>';
  const kind=assignKind(d);if(!kind)return html;
  html+='<p class="muted">'+help[kind]+'</p>';
  const members=candidates(d.author_id,shares.map(s=>s.user_id));
  if(shares.length>=max)return html+'<p class="muted">한 문서에 지정할 수 있는 '+max+'명을 모두 채웠습니다.</p>';
  if(!members.length)return html+'<p class="muted">더 지정할 직원이 없습니다.</p>';
  return html+'<form class="workform" data-action="doc_share_add" data-share-doc="'+esc(d.id)+'" data-share-kind="'+kind+'"><fieldset><legend>'+labels[kind]+' 대상</legend>'+checks(members)+'</fieldset><div class="actions"><button type="submit">'+(kind==='cc'?'참조 지정':'공람 보내기')+'</button></div></form>';
 }
 const detail=(d,shares=null)=>'<section class="attachment-section" data-share-section="'+esc(d.id)+'">'+body(d,shares)+'</section>';
 // Look the section up again after each await: the screen may have been redrawn or changed.
 const paint=(d,shares,error)=>{const box=main.querySelector('[data-share-section]');if(box?.dataset?.shareSection===d.id)box.innerHTML=body(d,shares,error)};
 async function refresh(d){
  const activeOrg=org;
  try{const r=await api({action:'doc_share_list',id:d.id});if(org===activeOrg)paint(d,r.shares)}
  catch(e){if(org===activeOrg)paint(d,null,e.message)}
 }
 async function opened(d){
  if(d.share_kind&&!d.share_read_at){
   const current=data;
   d.share_read_at=new Date().toISOString(); // Set first so a redraw does not send it twice.
   try{
    await api({action:'doc_share_read',id:d.id});
    if(current.documentCounts?.shared_unread)current.documentCounts.shared_unread--;
    if(current.shares?.unread)current.shares.unread--;
   }catch(e){d.share_read_at=null;say('공람 확인을 기록하지 못했습니다. '+e.message)}
  }
  await refresh(d);
 }
 function click(b){
  const id=b.dataset.shareRetry;if(!id)return false;
  const d=lookupDoc(id);if(d){paint(d,null);void refresh(d)}
  return true;
 }
 async function add(form){
  if(busy)return;
  const id=form.dataset.shareDoc,kind=form.dataset.shareKind,userIds=picked(form),d=lookupDoc(id);
  if(!d)return;
  if(!userIds.length||userIds.length>max){say('기관 직원을 1~30명 선택해 주세요.');return}
  const button=form.querySelector('button');busy=true;button.disabled=true;
  try{const r=await api({action:'doc_share_add',id,kind,userIds});await refresh(d);say(labels[kind]+' 대상 '+r.added+'명을 지정했습니다.')}
  catch(e){say(e.message)}
  finally{busy=false;button.disabled=false}
 }
 function submit(b,form){if(b.action!=='doc_share_add')return false;void add(form);return true}
 return {sharePicker:picker,sharePicked:picked,shareAfterSubmit:afterSubmit,shareTabLabel:tabLabel,shareDetail:detail,shareOpened:opened,shareClick:click,shareSubmit:submit};
})();
