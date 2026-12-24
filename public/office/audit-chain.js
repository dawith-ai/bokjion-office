// Audit tab: paged activity log, chain verification and export. Uses office.js globals org, tab, esc, api, say, name, date.
const {renderAuditChain,auditChainClick}=(()=>{
 let state=null;
 const short=h=>String(h).slice(0,16).replace(/(.{4})(?=.)/g,'$1 ');
 const alertBox=text=>'<p class="notice" role="alert">'+esc(text)+'</p>';
 function verdict(s){
  if(s.progress)return '<p class="muted">'+esc(s.progress)+'</p>';
  const r=s.report;if(!r)return '';
  let html='';
  if(r.firstBroken)html+=alertBox(r.firstBroken.seq+'번째 기록에서 변조 가능성이 발견되었습니다. 백업본과 대조하세요.');
  else if(r.unsealed)html+=alertBox('아직 확인값이 붙지 않은 기록이 '+r.unsealed+'건 있습니다. 잠시 뒤 다시 검증해 주세요.');
  else if(!r.head)html+='<p class="muted">검증할 기록이 없습니다.</p>';
  else html+='<p><strong>'+esc(r.total+'건 모두 이상 없음 · 확인값 '+short(r.head.hash))+'</strong></p><p class="muted">이 확인값을 월말 운영 기록에 적어 두면 나중에 대조할 수 있습니다.</p>';
  if(r.anchorMatch===false)html+=alertBox('적어 둔 확인값과 일치하지 않습니다. 백업본과 대조하세요.');
  if(r.anchorMatch===true)html+='<p class="muted">적어 둔 확인값과 일치합니다.</p>';
  return html;
 }
 function draw(){
  const s=state,off=s.working?' disabled':'';
  s.box.innerHTML='<div class="panel"><h2>활동 기록</h2><p class="muted">결재·근태·설정 변경 기록은 업무 화면에서 고치거나 지울 수 없습니다. 기록마다 앞 기록과 이어진 확인값이 붙어, 누군가 데이터베이스에서 일부를 바꾸면 검증에서 드러납니다. 서버 관리자가 전체를 다시 만드는 경우까지 대비하려면 확인값을 기관 밖 문서에 따로 적어 두세요.</p>'
   +'<fieldset><legend>적어 둔 확인값과 대조</legend><div class="form-grid"><label>순번<input type="number" min="1" data-audit-seq value="'+esc(s.seq)+'"></label><label>확인값<input data-audit-hash maxlength="90" autocomplete="off" value="'+esc(s.hash)+'"></label></div></fieldset>'
   +'<div class="actions"><button type="button" class="primary" data-audit="verify"'+off+'>기록 검증</button><button type="button" data-audit="export"'+off+'>엑셀로 내보내기</button></div>'
   +'<div aria-live="polite">'+verdict(s)+'</div></div>'
   +'<div class="panel"><ul class="list">'+(s.rows.length?s.rows.map(a=>'<li><strong>'+esc(a.action)+'</strong><p class="muted">'+esc(a.seq)+'번 · '+esc(name(a.actor_id))+' · '+esc(date(a.created_at))+'</p><p>'+esc(readable(a.detail))+'</p></li>').join(''):'<li class="empty">'+(s.loaded?'기록이 없습니다.':'기록을 불러오는 중입니다.')+'</li>')+'</ul>'
   +(s.hasMore?'<div class="actions"><button type="button" data-audit="more"'+off+'>더 보기</button></div>':'')+'</div>';
 }
 // Results that arrive after the user switched institution or tab are not drawn.
 const current=s=>s===state&&org===s.org;
 // 일부 기록은 값을 JSON으로 남긴다. 저장된 원문은 그대로 두고 화면에서만 풀어 쓴다.
 function readable(text){
  if(!text?.startsWith('{'))return text;
  let d;try{d=JSON.parse(text)}catch{return text}
  const modes={pay:'수당',time_off:'보상휴가',review:'개별 검토'};
  return [typeof d.target==='string'?name(d.target):'',d.year?d.year+'년'+(typeof d.target==='number'?' → '+d.target+'년':''):'',d.month||'',d.minutes!==undefined?duration(d.minutes):'',d.mode?modes[d.mode]||d.mode:'',d.reason?'사유: '+d.reason:''].filter(Boolean).join(' · ');
 }
 const update=s=>{if(current(s)&&tab==='audit')draw()};
 async function run(s,work){
  if(s.working)return;s.working=true;update(s);
  try{await work()}catch(e){if(current(s))say(e.message)}
  finally{s.working=false;s.progress='';update(s)}
 }
 const loadPage=(s,more)=>run(s,async()=>{
  const r=await api(more&&s.rows.length?{action:'audit_page',beforeSeq:s.rows.at(-1).seq}:{action:'audit_page'});
  if(!current(s))return;
  s.rows=more?s.rows.concat(r.rows):r.rows;s.hasMore=r.hasMore;s.loaded=true;
 });
 const verify=s=>run(s,async()=>{
  s.report=null;
  const seq=String(s.seq).trim(),hash=String(s.hash).trim();
  if(!seq!==!hash)throw new Error('대조하려면 순번과 확인값을 함께 입력해 주세요.');
  const body={action:'audit_verify',...(seq?{expectedHead:{seq:Number(seq),hash}}:{})};
  s.progress='검증 중입니다.';update(s);
  let fromSeq=1,checked=0,r;
  for(;;){
   r=await api({...body,fromSeq});
   if(!current(s))return;
   checked+=r.checked;
   if(!r.nextSeq||r.nextSeq<=fromSeq)break;
   fromSeq=r.nextSeq;
   s.progress='검증 중 '+checked+' / '+(r.total+r.unsealed)+'건';update(s);
  }
  s.report=r;
 });
 function csv(rows){
  const cell=v=>{const t=String(v??'');return '"'+(/^[=+\-@\t\r]/.test(t)?"'"+t:t).replaceAll('"','""')+'"'};
  return '\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n';
 }
 const exportAll=s=>run(s,async()=>{
  const all=[];let fromSeq=1;
  while(fromSeq){
   const r=await api({action:'audit_export',fromSeq});
   if(!current(s))return;
   all.push(...r.rows);
   fromSeq=r.nextSeq>fromSeq?r.nextSeq:null;
   s.progress='내보내는 중 '+all.length+'건';update(s);
  }
  const last=all.at(-1);
  const rows=[['순번','시각','직원','직원 ID','문서 번호','작업','내용','확인값'],...all.map(a=>[a.seq,a.created_at,name(a.actor_id),a.actor_id,a.document_id??'',a.action,a.detail,a.hash])];
  if(last)rows.push(['마지막 확인값',last.seq,'','','','','',last.hash]);
  const xlsx=typeof XlsxLite!=='undefined';
  const data=xlsx?await XlsxLite.write([{name:'활동 기록',rows}]):csv(rows);
  const url=URL.createObjectURL(new Blob([data],{type:xlsx?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='복지온_활동기록.'+(xlsx?'xlsx':'csv');a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 });
 function renderAuditChain(box){
  if(!state||state.org!==org)state={org,rows:[],hasMore:false,loaded:false,report:null,progress:'',working:false,seq:'',hash:''};
  // A new box means the tab was entered again, so the newest records are reloaded.
  const entered=state.box!==box;state.box=box;draw();
  if(entered)void loadPage(state,false);
 }
 function auditChainClick(b){
  const kind=b.dataset.audit;if(!kind)return false;
  const s=state;if(!s||s.org!==org||s.working)return true;
  s.seq=s.box.querySelector('[data-audit-seq]')?.value??s.seq;
  s.hash=s.box.querySelector('[data-audit-hash]')?.value??s.hash;
  if(kind==='verify')void verify(s);else if(kind==='export')void exportAll(s);else if(kind==='more')void loadPage(s,true);
  return true;
 }
 return {renderAuditChain,auditChainClick};
})();
