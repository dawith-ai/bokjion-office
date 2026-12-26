/* 내 결재선과 협조. 문서 쓰기의 결재선(chain)과 업무 양식의 결재자 칸이 함께 쓴다. */
let chainCoop=[];
const coopNow=()=>chain.slice(0,-1).filter(id=>id&&chainCoop.includes(id));
const lineLabel=x=>x.approvers.map(id=>name(id)+(x.cooperators.includes(id)?'(협조)':'')).join(' → ');
// 저장한 뒤 결재 권한이 없어진 사람은 뺀다. 남는 사람이 없으면 고를 수 없다.
const lineChain=x=>{const ok=new Set(approverCandidates().map(m=>m.user_id));return x.approvers.filter(id=>ok.has(id))};
function linePicker(){
 const lines=(data.approvalLines||[]).filter(x=>lineChain(x).length);
 return lines.length?'<label>내 결재선에서 고르기<select data-line-pick><option value="">직접 고르기</option>'+lines.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name+' · '+lineLabel(x))+'</option>').join('')+'</select></label>':'';
}
const lineSaver=()=>'<details class="sub-details line-save"><summary>이 결재선을 저장해 두기</summary><div class="inline-form"><label>결재선 이름<input data-line-name maxlength="30" placeholder="예: 우리 팀 지출"></label><button type="button" data-line-save>저장</button></div>'+
 ((data.approvalLines||[]).length?'<ul class="list">'+data.approvalLines.map(x=>'<li class="row"><span><strong>'+esc(x.name)+'</strong><br><small>'+esc(lineLabel(x))+'</small></span><button type="button" data-line-delete="'+esc(x.id)+'" aria-label="'+esc(x.name)+' 결재선 지우기">지우기</button></li>').join('')+'</ul>':'')+'</details>';
const coopCheck=(attr,on)=>'<label class="check coop"><input type="checkbox" '+attr+(on?' checked':'')+'>협조만 받기</label>';
const coopHelp='<p class="muted">협조는 결재 전에 내용을 확인해 주는 자리입니다. 결재란에 "협조"로 나옵니다. 마지막 사람은 결재를 해야 합니다.</p>';
// 양식의 결재자 칸에서 지금 고른 값을 읽는다.
function fieldLine(box){
 const rows=[...box.querySelectorAll('select[name^=approver]')].map(s=>({id:s.value,coop:!!box.querySelector('[data-coop-step="'+s.name.slice(8)+'"]')?.checked})).filter(x=>x.id);
 return {approvers:rows.map(x=>x.id),cooperators:rows.filter(x=>x.coop).map(x=>x.id)};
}
// 업무 양식에서 서버로 보내기 직전에 협조자를 붙인다. 협조가 없으면 아무것도 더하지 않는다. 마지막 사람이 협조로 되어 있으면 서버가 알려 준다.
function withCoop(b,f){const box=f.querySelector?.('[data-approver-box]');if(!box||!b.approvers)return b;const {cooperators}=fieldLine(box);return cooperators.length?{...b,cooperators}:b}
async function lineWork(body,message){
 if(busy)return;busy=true;
 try{await api(body);data.approvalLines=(await api()).approvalLines;say(message)}catch(e){say(e.message);return false}finally{busy=false}
 return true;
}
// 쓰던 내용이 지워지지 않게 결재선 자리만 다시 그린다.
function redrawLine(from,line){
 const box=from.closest('[data-approver-box]');
 if(box){const next=line||fieldLine(box),holder=document.createElement('div');holder.innerHTML=approverFields(next.approvers,next.cooperators);box.replaceWith(holder.firstElementChild);return}
 const f=composerForm();if(!f)return;composerState=readComposer(f);if(line){chain=[...line.approvers];chainCoop=[...line.cooperators]}render();scheduleComposer();
}
document.addEventListener('change',e=>{
 const t=e.target;if(!t.matches)return;
 if(t.matches('[data-line-pick]')&&t.value){const x=data.approvalLines.find(y=>y.id===t.value),approvers=lineChain(x);
  redrawLine(t,{approvers,cooperators:x.cooperators.filter(id=>approvers.slice(0,-1).includes(id))});if(approvers.length<x.approvers.length)say('지금 결재할 수 없는 사람은 뺐습니다. 결재선을 확인하세요.')}
 // 사람을 바꿔도 체크한 자리가 협조다. 화면에 보이는 대로 다시 읽는다.
 else if(t.matches('[data-coop],[data-approver]'))chainCoop=[...composerForm().querySelectorAll('[data-coop]:checked')].map(x=>chain[+x.dataset.coop]);
});
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
 if('lineSave'in d){
  const box=b.closest('[data-approver-box]'),line=box?fieldLine(box):{approvers:chain.filter(Boolean),cooperators:coopNow()},title=b.closest('.line-save').querySelector('[data-line-name]').value.trim();
  if(!title||!line.approvers.length){say(title?'결재자를 먼저 고르세요.':'결재선 이름을 적으세요.');return}
  if(data.approvalLines.some(x=>x.name===title)&&!confirm('같은 이름의 결재선을 지금 것으로 바꿀까요?'))return;
  if(await lineWork({action:'line_save',name:title,...line},'결재선을 저장했습니다. 다음에는 "내 결재선에서 고르기"에서 고르세요.')&&b.isConnected)redrawLine(b);
 }else if(d.lineDelete&&confirm('저장한 결재선을 지울까요? 올린 문서는 그대로입니다.')){if(await lineWork({action:'line_delete',id:d.lineDelete},'지웠습니다.')&&b.isConnected)redrawLine(b)}
});
