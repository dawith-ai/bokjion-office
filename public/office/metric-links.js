const MetricLinks=(()=>{
 const max=6,sent=new Map();
 const month=()=>new Date(Date.now()+9*3600000).getUTCMonth()+1;
 const year=()=>new Date(Date.now()+9*3600000).getUTCFullYear();
 const options=(rows,selected,placeholder)=>(placeholder?'<option value="">'+placeholder+'</option>':'')+rows.map(([v,t])=>'<option value="'+esc(v)+'"'+(String(v)===String(selected)?' selected':'')+'>'+esc(t)+'</option>').join('');
 const metricsOf=projectId=>(data.modules?.metrics||[]).filter(x=>x.project_id===projectId).map(x=>[x.id,x.name+' ('+x.unit+')']);
 // Accepts both editor rows {metricId,month,value,projectId?} and metric_link_list rows.
 function row(link={}){
  const metricId=link.metricId||link.metric_id||'';
  const projectId=link.projectId||link.project_id||(data.modules?.metrics||[]).find(x=>x.id===metricId)?.project_id||'';
  const projects=(data.modules?.projects||[]).filter(p=>p.year===year()||p.id===projectId).map(p=>[p.id,p.code+' '+p.name]);
  return '<div class="form-grid" data-link-row>'+
   '<label>사업<select data-link-project>'+options(projects,projectId,'사업 선택')+'</select></label>'+
   '<label>지표<select data-link-metric>'+options(metricsOf(projectId),metricId,'지표 선택')+'</select></label>'+
   '<label>월<select data-link-month>'+options(Array.from({length:12},(_,i)=>[i+1,(i+1)+'월']),link.month||month())+'</select></label>'+
   '<label>실적 값<input type="number" min="1" max="1000000000" step="1" data-link-value value="'+esc(link.value??'')+'"'+(metricId?' required':'')+'></label>'+
   '<div class="actions"><button type="button" data-link-remove>삭제</button></div></div>';
 }
 const editor=(links=[])=>'<fieldset data-link-editor><legend>사업 실적 연결 (선택)</legend><div data-link-rows>'+links.slice(0,max).map(row).join('')+'</div>'+
  '<div class="actions"><button type="button" data-link-add'+(links.length>=max?' disabled':'')+'>실적 추가</button></div>'+
  '<p class="muted">결재가 끝나면 이 값이 해당 월 실적에 더해집니다. 실적을 따로 다시 입력하지 않아도 됩니다.</p></fieldset>';
 const read=form=>[...form.querySelectorAll('[data-link-row]')].map(r=>({metricId:r.querySelector('[data-link-metric]').value,month:Number(r.querySelector('[data-link-month]').value),value:Number(r.querySelector('[data-link-value]').value)})).filter(l=>l.metricId&&l.value);
 const key=links=>JSON.stringify(links.map(l=>({metricId:l.metricId,month:l.month,value:l.value})));
 async function sync(draftId,links){
  const next=key(links);
  // An editor never filled for this draft must not erase what the server holds.
  if(!draftId||sent.get(draftId)===next||(!sent.has(draftId)&&!links.length))return;
  await api({action:'metric_link_set',docId:draftId,links});
  sent.set(draftId,next);
 }
 async function restore(form,draftId){
  const {links}=await api({action:'metric_link_list',docId:draftId});
  const rows=links.map(l=>({metricId:l.metric_id,projectId:l.project_id,month:l.month,value:l.value}));
  sent.set(draftId,key(rows));
  const box=form.querySelector('[data-link-editor]');
  if(box&&rows.length){box.outerHTML=editor(rows);const d=form.querySelector('[data-link-editor]').closest('details');if(d)d.open=true}
  return rows;
 }
 function detailHtml(d,links){
  if(!links.length)return '';
  const state=l=>l.applied_at?'반영 완료 '+esc(date(l.applied_at)):['draft','pending'].includes(d.status)?'결재 완료 후 반영':'미반영';
  const may=d.author_id===data.user.id||(d.approvers||[]).includes(data.user.id)||['admin','manager'].includes(data.role);
  return '<h3>사업 실적 연결</h3><div class="table-scroll" tabindex="0" role="region" aria-label="표 가로 스크롤"><table class="ledger"><thead><tr>'+['사업','지표','월','실적 값','상태'].map(h=>'<th scope="col">'+h+'</th>').join('')+'</tr></thead><tbody>'+
   links.map(l=>'<tr>'+[esc(l.year+' '+l.project_code+' '+l.project_name),esc(l.metric_name),l.month+'월',esc('+'+Number(l.value).toLocaleString('ko-KR')+' '+l.unit),state(l)].map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+
   (may&&d.status==='approved'&&links.some(l=>!l.applied_at)?'<div class="actions"><button type="button" data-metric-apply="'+esc(d.id)+'">실적 반영</button></div>':'');
 }
 async function load(d){
  const find=()=>[...document.querySelectorAll('[data-metric-detail]')].find(x=>x.dataset.metricDetail===d.id);
  if(!find())return;
  try{const {links}=await api({action:'metric_link_list',docId:d.id});const box=find();if(box)box.innerHTML=detailHtml(d,links)}
  catch(e){const box=find();if(box)box.innerHTML='<p class="muted">사업 실적 연결: '+esc(e.message)+'</p>'}
 }
 // Returns a placeholder; it is filled after the caller has put it into the page.
 function detail(d){setTimeout(()=>load(d),0);return '<section data-metric-detail="'+esc(d.id)+'"></section>'}
 function change(e){
  const t=e.target,r=t.closest?.('[data-link-row]');if(!r)return false;
  if(t.matches('[data-link-project]'))r.querySelector('[data-link-metric]').innerHTML=options(metricsOf(t.value),'','지표 선택');
  r.querySelector('[data-link-value]').required=!!r.querySelector('[data-link-metric]').value;
  return true;
 }
 async function apply(docId){
  try{
   const r=await api({action:'metric_link_apply',docId});
   await window.load?.();await window.openDocument?.(docId);
   say(r.applied+'건을 실적에 반영했습니다.'+(r.remaining?' '+r.remaining+'건은 반영하지 못했습니다. 실적 상한(10억)을 확인해 주세요.':''));
  }catch(e){say(e.message)}
 }
 function click(b){
  if(b.dataset.metricApply!==undefined){b.disabled=true;apply(b.dataset.metricApply).finally(()=>{b.disabled=false});return true}
  const add=b.dataset.linkAdd!==undefined;
  if(!add&&b.dataset.linkRemove===undefined)return false;
  const box=b.closest('[data-link-editor]'),rows=box.querySelector('[data-link-rows]');
  if(add){if(rows.children.length<max)rows.insertAdjacentHTML('beforeend',row())}else b.closest('[data-link-row]').remove();
  box.querySelector('[data-link-add]').disabled=rows.children.length>=max;
  // Lets the composer's change listener schedule an autosave.
  box.dispatchEvent(new Event('change',{bubbles:true}));
  return true;
 }
 return {editor,read,sync,restore,detail,detailHtml,change,click};
})();
const metricLinkEditor=MetricLinks.editor,metricLinkRead=MetricLinks.read,metricLinkSync=MetricLinks.sync,metricLinkRestore=MetricLinks.restore,metricLinkDetail=MetricLinks.detail,metricLinkChange=MetricLinks.change,metricLinkClick=MetricLinks.click;
document.addEventListener('change',metricLinkChange);
