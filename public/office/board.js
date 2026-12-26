/* 공지와 읽음 확인. */
let boardOpen=null,boardEdit=null;
const boardPoster=()=>['admin','manager'].includes(data.role);
// 새로 온 직원에게 지난 공지가 모두 안 읽은 것으로 쌓이지 않게, 한 달이 지난 공지는 위에 둔 것만 센다.
const boardUnread=()=>(data.announcements||[]).filter(a=>!a.seen&&(a.pinned||Date.now()-Date.parse(a.announced_at)<30*86400000));
function boardForm(){
 const x=boardEdit||{};
 return form('announce_save',(x.id?'<input type="hidden" name="id" value="'+esc(x.id)+'">':'')+'<label>제목<input name="title" maxlength="100" required value="'+esc(x.title||'')+'"></label><label>내용<textarea name="body" maxlength="5000" rows="7" required>'+esc(x.body||'')+'</textarea></label>'+
  orgCheck('pinned','목록 맨 위에 두기',!!x.pinned)+(x.id?orgCheck('again','고친 내용을 모두에게 다시 확인받기',false,'지금까지의 읽음 기록을 지우고 새 공지로 알립니다. 오타만 고쳤으면 켜지 마세요.'):''),x.id?'고친 내용 저장':'공지 올리기')+(x.id?'<div class="actions"><button type="button" data-board-cancel>고치지 않기</button></div>':'');
}
function renderBoard(box){
 const list=data.announcements||[],unread=boardUnread().length;
 if(boardOpen&&!list.some(a=>a.id===boardOpen.notice.id))boardOpen=null;
 box.innerHTML='<div class="home-top"><div><h1>공지</h1><p>'+(unread?'읽지 않은 공지가 '+unread+'건 있습니다.':'기관에서 알리는 소식입니다.')+'</p></div></div>'+
  (boardPoster()?'<details class="panel work-details" data-board-edit'+(boardEdit?' open':'')+'><summary>'+(boardEdit?'공지 고치기':'공지 쓰기')+'</summary><p class="muted">모든 직원이 봅니다. 누가 읽었는지는 올린 사람과 기관 관리자만 봅니다. 이용자 이름이나 상담 내용은 적지 마세요.</p>'+boardForm()+'</details>':'')+
  (boardOpen?boardView():'')+
  '<section class="panel"><h2>공지 목록</h2>'+(list.length?'<ul class="list">'+list.map(a=>'<li><button class="doc" data-board-open="'+esc(a.id)+'"><div class="row"><strong>'+(a.pinned?'<span class="status">중요</span> ':'')+esc(a.title)+'</strong>'+(a.seen?'':'<span class="status pending">안 읽음</span>')+'</div><div class="muted">'+esc(name(a.created_by))+' · '+date(a.announced_at)+'</div></button></li>').join('')+'</ul>':'<p class="empty">아직 올린 공지가 없습니다.</p>')+'</section>';
}
function boardView(){
 const {notice:n,may,reads}=boardOpen,left=(reads||[]).filter(r=>!r.read_at),done=(reads||[]).filter(r=>r.read_at);
 return '<article class="panel board-view" data-board-view tabindex="-1"><h2>'+esc(n.title)+'</h2><p class="muted">'+esc(name(n.created_by))+' · '+date(n.announced_at)+(n.updated_at!==n.announced_at?' · '+date(n.updated_at)+' 고침':'')+'</p><p class="board-body">'+esc(n.body)+'</p>'+
  (reads?'<h3>읽음 확인 '+done.length+' / '+reads.length+'명</h3><p>'+(left.length?'<strong>아직 읽지 않음:</strong> '+left.map(r=>esc(name(r.user_id))).join(', '):reads.length?'모두 읽었습니다.':'다른 직원이 아직 없습니다.')+'</p>'+(done.length?'<details class="doc-history"><summary>읽은 직원과 시각</summary><ul>'+done.map(r=>'<li>'+esc(name(r.user_id))+' <span class="muted">'+date(r.read_at)+'</span></li>').join('')+'</ul></details>':''):'')+
  '<div class="actions">'+(may&&boardPoster()?'<button type="button" data-board-change>고치기</button><button type="button" class="danger" data-board-delete>지우기</button>':'')+'<button type="button" data-board-close>닫기</button></div></article>';
}
const boardDirty=()=>{const f=main.querySelector('form[data-action=announce_save]');return !!f&&[f.elements.title,f.elements.body].some(x=>x.value!==x.defaultValue)};
function boardLeave(){return !boardDirty()||confirm('쓰던 공지가 저장되지 않았습니다. 지우고 계속할까요?')}
async function openAnnouncement(id){
 if(busy||!boardLeave()||!leaveComposer())return;busy=true;const forOrg=org;
 try{
  const r=await api({action:'announce_open',id});if(org!==forOrg)return;
  boardOpen=r;boardEdit=null;const seen=(data.announcements||[]).find(a=>a.id===id);if(seen)seen.seen=1;
  // 알림으로 바로 열었는데 목록이 옛것이면 새로 받는다.
  if(!seen)data=await api();
  resetComposer();tab='board';selected='';render();const view=main.querySelector('[data-board-view]');view?.scrollIntoView?.({block:'start'});view?.focus?.({preventScroll:true});
 }catch(e){say(e.message)}finally{busy=false}
}
function homeAnnouncements(){
 const list=boardUnread();
 return !list.length?'':'<section class="panel"><div class="row"><h2>읽지 않은 공지</h2><button data-tab="board" class="doc-link">모두 보기</button></div><ul class="list">'+list.slice(0,3).map(a=>'<li><button class="doc" data-board-open="'+esc(a.id)+'"><strong>'+esc(a.title)+'</strong><div class="muted">'+esc(name(a.created_by))+' · '+date(a.announced_at)+'</div></button></li>').join('')+'</ul></section>';
}
function boardSubmit(b){
 if(b.action!=='announce_save')return false;
 b.pinned=!!b.pinned;if(b.id){b.again=!!b.again;b.version=boardEdit?.version}
 void action(b);return true;
}
// 저장한 뒤에는 열어 둔 내용이 옛것이므로 닫는다.
const boardSaved=()=>{boardEdit=null;boardOpen=null};
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
 if(d.boardOpen)void openAnnouncement(d.boardOpen);
 else if('boardClose'in d){if(boardLeave()){boardOpen=null;render()}}
 else if('boardCancel'in d){boardEdit=null;render()}
 else if('boardChange'in d){if(!boardLeave())return;boardEdit=boardOpen.notice;render();const f=main.querySelector('[data-board-edit]');f.scrollIntoView?.({block:'start'});f.querySelector('[name=title]').focus({preventScroll:true})}
 else if('boardDelete'in d){const n=boardOpen.notice;if(confirm('이 공지를 지울까요? 읽음 기록도 함께 지워집니다.'))void action({action:'announce_delete',id:n.id,version:n.version})}
});
