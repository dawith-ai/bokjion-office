/* 공문 대장: 받은 공문 접수, 담당과 처리, 보낸 공문 기록. 인쇄와 엑셀은 화면에 보이는 줄만 낸다. */
const letterWays=['전자문서','이메일','팩스','우편','직접 전달'],letterBooks={in:'받은 공문',out:'보낸 공문'};
let letterBook='in',letterYear=0,letterData=null,letterWord='',letterOpen=false,letterTurn=0;
const letterWay=(selected='')=>'<label>방법<select name="method" required>'+letterWays.map(x=>orgOption(x,x,x===selected)).join('')+'</select></label>';
const letterMembers=(selected,label='담당자')=>'<label>'+label+'<select name="handlerId" required>'+(memberOpts().some(([id])=>id===selected)?'':'<option value="">담당자 고르기</option>')+memberOpts().map(([id])=>orgOption(id,memberLabel(id),id===selected)).join('')+'</select></label>';
const letterKeeps=d=>d.author_id===data.user.id||data.role==='admin'||(orgSettingsNow().letterClerks||[]).includes(data.user.id);
const letterLate=x=>x.due_on&&!x.done_at&&x.due_on<koreaToday();

function renderLetters(box){
 const now=Number(koreaToday().slice(0,4));letterYear||=now;
 box.innerHTML='<div class="home-top"><div><h1>공문 대장</h1><p>다른 기관과 주고받은 공문을 한 곳에 적어 둡니다.</p></div></div>'+letterForm()+
  '<section class="panel" data-letters><div class="subtabs" role="group" aria-label="대장 종류">'+Object.entries(letterBooks).map(([k,v])=>'<button type="button" data-letter-book="'+k+'" aria-pressed="'+(k===letterBook)+'">'+v+'</button>').join('')+'</div>'+
  '<div class="filterbar"><label>연도<select data-letter-year>'+Array.from({length:6},(_,i)=>now-i).map(y=>orgOption(y,y+'년',y===letterYear)).join('')+'</select></label><label>찾기<input type="search" data-letter-word maxlength="100" placeholder="제목, 기관, 담당자" value="'+esc(letterWord)+'"></label>'+
  '<button type="button" data-letter-print>인쇄·PDF</button><button type="button" data-letter-xlsx>엑셀 저장</button></div>'+
  '<label class="check-name"><input type="checkbox" data-letter-open'+(letterOpen?' checked':'')+'> <span data-letter-open-text></span></label>'+
  '<p class="muted" data-letter-count aria-live="polite"></p><div data-letter-result><p class="muted">대장을 불러오는 중입니다.</p></div>'+
  (letterAll()?'':'<p class="muted">내가 올렸거나 맡았거나 결재한 공문만 보입니다. 모두 봐야 하면 관리자에게 기관 설정의 공문 대장 담당자로 지정해 달라고 하세요.</p>')+'</section>';
 letterPaint();void letterLoad();
}
const letterAll=()=>data.role==='admin'||(orgSettingsNow().letterClerks||[]).includes(data.user.id);
function letterForm(){
 const opts=approverCandidates().map(m=>[m.user_id,memberLabel(m.user_id)]);
 return boxDetails('받은 공문 접수하기',helpHint('받은 공문을 대장에 적고 담당자를 정합니다.','inbox')+form('letter_receive',
  '<div class="form-grid">'+field('보낸 곳','sender','maxlength="100" placeholder="예: 햇살구청 복지정책과"')+'<label>보낸 곳의 문서번호 (선택)<input name="senderNo" maxlength="60" placeholder="예: 복지정책과-1234"></label></div>'+
  field('제목','title','maxlength="150"')+'<div class="form-grid"><label>받은 날<input type="date" name="receivedOn" required value="'+koreaToday()+'" max="'+koreaToday()+'"></label>'+letterWay()+letterMembers(data.user.id)+'<label>처리 기한 (선택)<input type="date" name="dueOn"></label></div>'+
  '<label>메모 (선택)<textarea name="memo" maxlength="2000" rows="2"></textarea></label>'+fileBox('공문 붙이기 (선택)','받은 PDF나 종이 공문을 찍은 사진을 붙입니다. 이용자 개인정보가 있으면 볼 사람을 먼저 확인하세요.')+
  '<fieldset><legend>결재 (선택)</legend><p class="muted">결재자를 고르지 않으면 접수만 합니다. 기관장에게 먼저 보여야 하면 결재자로 고르세요.</p><div class="form-grid">'+[1,2].map(i=>choice(i+'차 결재자','approver'+i,opts,false)).join('')+'</div></fieldset>','공문 접수'));
}
async function letterLoad(){
 const box=main.querySelector('[data-letters]');if(!box)return;
 const turn=++letterTurn,forOrg=org;box.querySelector('[data-letter-count]').textContent='';
 try{const r=await api({action:'letter_book',book:letterBook,year:letterYear});if(turn!==letterTurn||org!==forOrg||!box.isConnected)return;letterData={...r,org:forOrg};letterPaint()}
 catch(e){if(turn===letterTurn&&box.isConnected){letterData=null;box.querySelector('[data-letter-result]').innerHTML='<p class="notice" role="alert">'+esc(e.message)+'</p><button type="button" data-letter-retry>다시 불러오기</button>'}}
}
const letterReady=()=>letterData&&letterData.org===org&&letterData.book===letterBook&&letterData.year===letterYear;
const letterNo=x=>x.registration_number?docNo(x.registration_number):'';
const letterDone=x=>x.status==='withdrawn'?'접수 취소':x.status==='rejected'?'반려':x.done_at?'처리 완료':x.status==='pending'?'결재 중':letterLate(x)?'기한 지남':'처리 전';
function letterRows(){
 const words=letterWord.toLowerCase().split(/\s+/).filter(Boolean);
 return letterData.rows.filter(x=>{
  if(letterOpen&&(letterBook==='in'?x.done_at||['withdrawn','rejected'].includes(x.status):x.sent_on))return false;
  const text=[x.title,x.sender,x.sender_no,x.receiver,x.note,x.done_note,letterNo(x),name(x.handler_id||x.author_id)].join(' ').toLowerCase();return words.every(w=>text.includes(w));
 });
}
function letterPaint(){
 const box=main.querySelector('[data-letters]');if(!box)return;
 box.querySelector('[data-letter-open-text]').textContent=letterBook==='in'?'아직 처리하지 않은 것만':'보낸 기록이 없는 것만';
 if(!letterReady())return;
 const rows=letterRows(),link=x=>'<button type="button" class="doc-link" data-doc="'+esc(x.id)+'">'+esc(x.title)+'</button>',small=x=>x?'<small>'+esc(x)+'</small>':'';
 box.querySelector('[data-letter-count]').textContent=letterBooks[letterBook]+' '+letterData.rows.length+'건'+(rows.length===letterData.rows.length?'':' 중 '+rows.length+'건');
 const table=letterBook==='in'?ledgerTable([['받은 날'],['접수번호'],['보낸 곳'],['제목'],['담당·처리']],rows.map(x=>[[(Number(x.received_on.slice(0,4))===letterYear?'':x.received_on.slice(0,4)+'. ')+bookDay(x.received_on),esc(letterNo(x)),esc(x.sender)+small(x.sender_no),link(x)+small(x.method),esc(name(x.handler_id))+small(letterDone(x)+(x.due_on&&!x.done_at?' · '+dayLabel(x.due_on)+'까지':'')+(x.done_note?' · '+x.done_note:''))],letterLate(x)&&letterDone(x)==='기한 지남'?'late':['withdrawn','rejected'].includes(x.status)?'void':'']))
  :ledgerTable([['보낸 날'],['문서번호'],['받는 곳'],['제목'],['기안·방법']],rows.map(x=>[[x.sent_on?bookDay(x.sent_on):'기록 없음',esc(letterNo(x)),esc(x.receiver||'적지 않음'),link(x)+small(x.note),esc(name(x.author_id))+small(x.method||'결재 '+dayLabel(x.approved_on))],x.sent_on?'':'late']));
 box.querySelector('[data-letter-result]').innerHTML='<article class="doc-print-sheet book-sheet"><div class="book-head">'+sheetOrg()+'<h3>공문 '+(letterBook==='in'?'접수':'발송')+' 대장</h3><p>'+letterYear+'년 · '+rows.length+'건'+(letterOpen||letterWord?' (고른 것만)':'')+'</p></div>'+
  (rows.length?table:'<p class="empty">'+(letterData.rows.length?'조건에 맞는 공문이 없습니다.':letterBook==='in'?letterYear+'년에 접수한 공문이 없습니다. 위의 받은 공문 접수하기에서 적습니다.':letterYear+'년에 결재가 끝난 공문이 없습니다.')+'</p>')+'<p class="ds-fine">조회 '+esc(date(new Date()))+'</p></article>';
}
async function letterExcel(){
 if(!letterReady())return;const rows=letterRows(),no=x=>letterNo(x).replace(/\u00a0/g,' '),who=id=>id?name(id):'';
 const sheet=letterBook==='in'?{name:'공문 접수 대장',widths:[12,15,24,20,40,12,12,12,12,12,30],rows:[['받은 날','접수번호','보낸 곳','보낸 곳 문서번호','제목','방법','담당자','처리 기한','상태','처리한 날','처리 결과'],...rows.map(x=>[x.received_on,no(x),x.sender,x.sender_no,x.title,x.method,who(x.handler_id),x.due_on,letterDone(x),x.done_at?letterDay(x.done_at):'',x.done_note])]}
  :{name:'공문 발송 대장',widths:[12,15,28,40,12,12,12,30],rows:[['보낸 날','문서번호','받는 곳','제목','방법','기안자','결재 끝난 날','메모'],...rows.map(x=>[x.sent_on||'',no(x),x.receiver||'',x.title,x.method||'',who(x.author_id),x.approved_on,x.note||''])]};
 try{saveFile(sheet.name.replaceAll(' ','')+'_'+letterYear+'.xlsx',await XlsxLite.write([sheet]),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}catch(e){say(e.message)}
}
const letterDay=x=>new Date(Date.parse(x)+32400000).toISOString().slice(0,10);

// ---- 문서를 열었을 때 옆에 나오는 공문 처리 ----
function letterPanel(d){
 const l=d.letter;if(!l)return '';
 const keeps=letterKeeps(d),id='<input type="hidden" name="docId" value="'+esc(d.id)+'">',more=(title,html)=>'<details class="doc-history gap-top"><summary>'+title+'</summary>'+html+'</details>';
 if(d.kind==='공문'){
  if(d.status!=='approved')return '';
  const f=form('letter_sent',id+'<label>보낸 날<input type="date" name="sentOn" required max="'+koreaToday()+'" value="'+(l.sent_on||koreaToday())+'"></label>'+field('받는 곳','receiver','maxlength="200" value="'+esc(l.receiver??splitKindBody('공문',splitTemplateBody(d.body).body).values['수신']??'')+'"')+letterWay(l.method||'')+'<label>메모 (선택)<input name="note" maxlength="200" placeholder="예: 담당자와 통화해 받은 것 확인" value="'+esc(l.note||'')+'"></label>','보낸 기록 저장');
  return '<section data-letter-panel><h3>공문 보내기</h3>'+(l.sent_on?'<p><strong>'+esc(sheetText(l.sent_on))+'</strong><br>'+esc(l.method)+'(으)로 보냄 · '+esc(l.receiver)+(l.note?'<br>'+esc(l.note):'')+'</p>'+(keeps?more('보낸 기록 고치기',f):''):'<p class="muted">복지온이 대신 보내지는 않습니다. 보낸 뒤 여기에 적으면 공문 대장에 올라갑니다.</p>'+(keeps?f:''))+'</section>';
 }
 if(!l.received_on||['withdrawn','rejected'].includes(d.status))return '';
 const may=keeps||l.handler_id===data.user.id;
 return '<section data-letter-panel><h3>받은 공문 처리</h3><p>담당 <strong>'+esc(name(l.handler_id))+'</strong>'+(l.due_on?'<br>'+(letterLate(l)?'<strong class="late">기한 지남</strong> · ':'')+esc(sheetText(l.due_on))+'까지':'')+'</p>'+
  (l.done_at?'<p><strong>처리 완료</strong> · '+esc(name(l.done_by))+' · '+date(l.done_at)+(l.done_note?'<br>'+esc(l.done_note):'')+'</p>'
   :!may?'':form('letter_done',id+'<input type="hidden" name="done" value="1"><label>처리 결과 (선택)<input name="note" maxlength="200" placeholder="예: 신청서를 이메일로 냄"></label>','처리 완료'))+
  '<div class="actions"><button type="button" data-letter-reply="'+esc(d.id)+'">답장 공문 쓰기</button></div>'+
  (may&&l.done_at?more('처리 전으로 되돌리기',form('letter_done',id+'<p class="muted">더 할 일이 남았을 때 씁니다. 담당자의 할 일에 다시 나옵니다.</p>','되돌리기')):'')+
  (may&&!l.done_at?more('담당자나 기한 바꾸기',form('letter_assign',id+letterMembers(l.handler_id)+'<label>처리 기한 (선택)<input type="date" name="dueOn" value="'+esc(l.due_on)+'"></label>','바꾸기')):'')+
  (keeps&&d.status==='approved'?more('접수 취소',form('letter_cancel',id+'<p class="muted">잘못 적었거나 두 번 접수했을 때 씁니다. 번호와 기록은 대장에 취소로 남습니다.</p><label>취소 사유<input name="reason" maxlength="200" required></label>','접수 취소')):'')+'</section>';
}
function letterReply(id){
 const d=lookupDoc(id),l=d?.letter;if(!l||!leaveComposer())return;
 resetComposer();chain=defaultChainFor(data.user.id);if(!chain.length)chain=[''];
 const from=l.sender+(l.sender_no?' '+l.sender_no:'')+'('+sheetText(l.received_on).replace(/\s*\(.\)$/,'')+' 접수)';
 composerState={kind:'공문',title:'',body:joinKindBody('공문',{'수신':l.sender},'DWDOC1:<p>1. 관련: '+esc(from)+' "'+esc(d.title)+'"</p><p>2. </p>'),approvers:chain.filter(Boolean)};
 savedKey=composerKey({kind:'일반 기안',title:'',body:'',approvers:[]});tab='write';selected='';render();main.querySelector('#title')?.focus();say('받은 공문을 관련 근거로 넣었습니다. 제목과 내용을 적으세요.');
}
// 반려된 접수의 내용을 접수 칸에 다시 옮긴다.
function letterAgain(id){
 const d=lookupDoc(id),l=d?.letter;if(!l||!leaveComposer())return;
 const lines=d.body.split('\n');show('letters');const f=main.querySelector('form[data-action=letter_receive]');if(!f)return;
 rewriteOf={id,type:'letter'};f.closest('details').open=true;
 for(const [k,v] of [['sender',l.sender],['senderNo',l.sender_no],['title',d.title],['receivedOn',l.received_on],['method',lines[4].slice('받은 방법: '.length)],['handlerId',l.handler_id],['dueOn',l.due_on],['memo',lines.slice(7).join('\n')],['approver1',d.approvers[0]],['approver2',d.approvers[1]||'']])f.elements[k].value=v;
 f.scrollIntoView({block:'start'});f.elements.sender.focus({preventScroll:true});say('반려된 공문의 내용을 옮겼습니다. 붙인 파일은 다시 붙여 주세요. 결재할 사람을 확인하고 접수하세요.');
}
function letterSubmit(b,f){
 if(!['letter_receive','letter_assign','letter_done','letter_cancel','letter_sent'].includes(b.action))return false;
 if(b.action==='letter_receive'){b.approvers=[b.approver1,b.approver2].filter(Boolean);if(new Set(b.approvers).size!==b.approvers.length){say('같은 결재자를 두 번 골랐습니다.');return true}delete b.approver1;delete b.approver2}
 if(b.action==='letter_done')b.done=!!b.done;
 if(b.action==='letter_cancel'&&!confirm('이 공문의 접수를 취소할까요? 대장에는 취소로 남습니다.'))return true;
 void action(withFiles(b,f));return true;
}
function letterTodos(){
 const l=data.letters;if(!l)return [];const today=koreaToday();
 return [...l.todo.map(x=>[x.lost?'담당자 퇴직':x.due_on&&x.due_on<today?'기한 지남':'받은 공문',x.title,esc(x.sender)+(x.due_on?' · '+dayLabel(x.due_on)+'까지':''),btn('열기','doc',x.id)]),
  ...l.unsent.map(x=>['공문 보내기',x.title,'결재가 끝났습니다. 보낸 뒤 기록해 주세요',btn('열기','doc',x.id)])];
}
document.addEventListener('change',e=>{const d=e.target.dataset;if(!d)return;if('letterYear'in d){letterYear=Number(e.target.value);void letterLoad()}else if('letterOpen'in d){letterOpen=e.target.checked;letterPaint()}});
document.addEventListener('input',e=>{if(e.target.dataset&&'letterWord'in e.target.dataset){letterWord=e.target.value;letterPaint()}});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
 if(d.letterBook){letterBook=d.letterBook;for(const x of main.querySelectorAll('[data-letter-book]'))x.setAttribute('aria-pressed',String(x===b));main.querySelector('[data-letter-result]').innerHTML='<p class="muted">대장을 불러오는 중입니다.</p>';letterPaint();void letterLoad()}
 else if('letterRetry'in d)void letterLoad();
 else if('letterPrint'in d){if(letterReady())printDawithDocument()}
 else if('letterXlsx'in d)void letterExcel();
 else if(d.letterReply)letterReply(d.letterReply);
 else if(d.letterAgain)letterAgain(d.letterAgain);
});
