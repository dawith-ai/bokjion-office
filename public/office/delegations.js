/* 대결자 지정과 여러 문서 한꺼번에 승인. 권한 판정은 서버가 하고, 여기서는 보여 주기만 한다. */
const canDecide=d=>d.status==='pending'&&data.role!=='staff'&&(d.approvers[d.step]===data.user.id||!!d.acting);
const isActing=d=>canDecide(d)&&d.approvers[d.step]!==data.user.id;
// 앞뒤 단계 결재자이기도 하면 전결권이 있을 때만 대신할 수 있다(서버가 판정). 화면에 알리고, 한꺼번에 승인에서는 뺀다.
const actsTwice=d=>isActing(d)&&d.approvers.includes(data.user.id);
const canBulk=d=>canDecide(d)&&!actsTwice(d);
// 전결: 내 차례이고 뒤에 남은 결재자가 있을 때만.
const canFinalize=d=>canDecide(d)&&!isActing(d)&&d.step<d.approvers.length-1&&!isCoop(d,data.user.id)&&(orgSettingsNow().finalApprovers||[]).includes(data.user.id);
const finalizeQuestion=d=>'전결로 최종 결재할까요?\n\n남은 결재('+d.approvers.slice(d.step+1).map(memberLabel).join(', ')+')는 생략되고 문서가 바로 끝납니다. 결재란의 내 칸에는 "전결", 마지막 칸에는 내 도장이 찍힙니다.';
const koreaToday=()=>new Date(Date.now()+32400000).toISOString().slice(0,10);
const dayLabel=x=>Number(x.slice(5,7))+'월\u00a0'+Number(x.slice(8))+'일';
function delegationNotices(){
 const me=data.user.id,today=koreaToday();
 return (data.delegations||[]).filter(g=>(g.from_user===me||g.to_user===me)&&g.start_date<=today).map(g=>'<p class="notice">'+
  (g.to_user===me?dayLabel(g.end_date)+'까지 <strong>'+esc(name(g.from_user))+'</strong>님을 대신해 결재합니다.':dayLabel(g.end_date)+'까지 <strong>'+esc(name(g.to_user))+'</strong>님이 내 문서를 대신 결재합니다. 나도 그대로 결재할 수 있습니다.')+'</p>').join('');
}
function delegationPanel(){
 if(data.role==='staff')return '';
 const admin=data.role==='admin',me=data.user.id,people=data.members.filter(canApprove),options=list=>list.map(m=>[m.user_id,memberLabel(m.user_id)]),today=koreaToday();
 const rows=(data.delegations||[]).map(g=>'<li class="row"><div><strong>'+esc(name(g.from_user))+' → '+esc(name(g.to_user))+'</strong><div class="muted">'+dayLabel(g.start_date)+' ~ '+dayLabel(g.end_date)+' · '+esc(g.reason)+'</div></div>'+(admin||g.from_user===me?btn('지정 취소','delegation-cancel',g.id):'')+'</li>').join('');
 const body=people.length<2?'<p class="muted">결재할 수 있는 직원이 두 명 이상일 때 지정할 수 있습니다.</p>':
  form('delegation_set',(admin?choice('자리를 비우는 사람','fromUserId',options(people),true,me):'')+choice('대신 결재할 사람','toUserId',options(admin?people:people.filter(m=>m.user_id!==me)))+
  '<div class="form-grid">'+field('시작일','startDate','type="date" value="'+today+'"')+field('종료일','endDate','type="date" min="'+today+'" value="'+today+'"')+field('사유','reason','maxlength="100" placeholder="예: 연차, 출장, 교육"')+'</div>'+
  '<p class="muted">그 기간에 들어온 문서와 이미 기다리던 문서를 모두 대신 결재할 수 있습니다. 대신 결재한 사람의 이름은 결재란에 "대결"로 남습니다. 본인이 올린 문서는 대신 결재할 수 없습니다. 한 문서에서 두 단계를 승인하는 일은 전결권이 있을 때만 됩니다. 전결권은 기관 관리자가 기관 설정의 결재 탭에서 줍니다.</p>','대결자 지정');
 return boxDetails('자리를 비울 때 대신 결재할 사람'+(rows?' ('+data.delegations.length+')':''),(rows?'<ul class="list">'+rows+'</ul>':'')+body);
}

// ---- 한꺼번에 승인 ----
let bulkNote='';
const bulkBar=docs=>docs.some(canBulk)?'<div class="bulk-bar"><label><input type="checkbox" data-bulk-all> 모두 고르기</label><button type="button" class="primary" data-bulk-approve disabled>고른 문서 승인</button></div>':'';
const bulkPick=d=>canBulk(d)?'<input type="checkbox" data-bulk="'+esc(d.id)+'" aria-label="'+esc(d.title)+' 고르기">':'';
const bulkPicked=()=>[...main.querySelectorAll('[data-bulk]:checked')].map(x=>x.dataset.bulk);
document.addEventListener('change',e=>{
 const t=e.target;if(!t.matches?.('[data-bulk],[data-bulk-all]'))return;
 const boxes=[...main.querySelectorAll('[data-bulk]')];
 if('bulkAll'in t.dataset)boxes.forEach(x=>x.checked=t.checked);
 const n=boxes.filter(x=>x.checked).length,button=main.querySelector('[data-bulk-approve]');
 main.querySelector('[data-bulk-all]').checked=n===boxes.length;
 button.disabled=!n;button.textContent=n?'고른 문서 '+n+'건 승인':'고른 문서 승인';
});
async function bulkApprove(){
 if(busy)return;const docs=bulkPicked().map(lookupDoc).filter(Boolean);if(!docs.length)return;
 if(!confirm('아래 문서 '+docs.length+'건을 승인할까요? 승인은 되돌릴 수 없습니다.\n\n'+docs.slice(0,10).map(d=>'· '+d.title+' ('+name(d.author_id)+')').join('\n')+(docs.length>10?'\n· 그 밖에 '+(docs.length-10)+'건':'')))return;
 busy=true;main.querySelectorAll('button,[data-bulk],[data-bulk-all]').forEach(x=>x.disabled=true);
 // 한 건씩 보내 문서마다 권한과 버전을 확인한다. 실패한 문서는 그대로 남고 나머지는 계속한다.
 const failed=[];let done=0;
 for(const d of docs){say('승인하는 중입니다. '+(done+failed.length+1)+' / '+docs.length);try{await api({action:'approve',id:d.id,version:d.version});done++}catch(e){failed.push(d.title+': '+e.message)}}
 bulkNote='<div class="notice" role="status"><p>'+done+'건을 승인했습니다.'+(failed.length?' '+failed.length+'건은 승인하지 못했습니다.':'')+'</p>'+(failed.length?'<ul>'+failed.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'')+'</div>';
 busy=false;say(done+'건을 승인했습니다.');await load();await searchDocs();
}
function delegationClick(b){const d=b.dataset;
 if('bulkApprove'in d){void bulkApprove();return true}
 if(d.delegationCancel){if(confirm('대결자 지정을 취소할까요?'))action({action:'delegation_cancel',id:d.delegationCancel});return true}
 return false;
}
