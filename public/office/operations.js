function transferUI(lines){return boxDetails('예산 항목 간 전용',form('budget_transfer','<div class="form-grid">'+choice('감액할 예산 항목','fromId',lines)+choice('증액할 예산 항목','toId',lines)+field('전용 금액 (원)','amount','type="number" min="1" max="1000000000000"')+'</div>'+area('전용 사유','reason')+'<p class="muted">동일 회계연도·재원의 항목에서 가용 예산 안에서만 처리합니다. 처리 후 이력이 남습니다. 기관 내부 사전승인 여부는 현재 별도 확인이 필요합니다.</p>','전용 기록'))}
function metricReviewUI(x,editable){const r=data.modules.metricReviews?.find(r=>r.metric_id===x.id&&r.version===x.version&&['pending','approved'].includes(r.status));return '<div class="row"><p class="muted">현재 버전 '+x.version+' · '+(r?tag(r.status):'검토 전')+'</p>'+(r?docLink(r.doc_id,'성과 검토 문서'):'')+'</div>'+(!r&&editable?form('metric_review_submit','<input type="hidden" name="metricId" value="'+esc(x.id)+'"><input type="hidden" name="version" value="'+x.version+'">'+approverFields(),'현재 실적 검토 상신'):'')+'<p class="muted">검토는 저장한 버전의 목표·실적 스냅샷입니다. 이후 수정하면 다시 검토가 필요합니다.</p>'}
function operationsSubmit(b){if(b.action==='budget_transfer'){b.fromVersion=data.modules.budgets.find(x=>x.id===b.fromId)?.version;b.toVersion=data.modules.budgets.find(x=>x.id===b.toId)?.version}if(b.action==='metric_review_submit')b.approvers=[b.approver1,b.approver2].filter(Boolean);return b}

function yearCopyUI(){
 const years=[...new Set(data.modules.projects.map(p=>p.year))].sort((a,b)=>b-a).filter(y=>y<2100);
 if(data.role!=='admin'||!years.length)return '';
 return boxDetails('다음 회계연도 초기 설정 복사','<p>이전 해의 사업, 예산 과목·재원, 성과지표를 새 연도에 등록합니다. 집행액, 신청, 결재, 결과 실적은 복사하지 않습니다. 대상 연도에 사업이 하나라도 있으면 중단됩니다.</p>'+form('year_copy',choice('기준 회계연도','year',years.map(y=>[y,y+' → '+(y+1)]))+choice('예산 복사 방식','budgetMode',[['empty','금액 0원 (기본 권장)'],['original','기존 본예산 금액 복사']])+choice('성과지표 목표','metricMode',[['empty','목표 0'],['plan','월별 목표 복사']])+field('복사 사유','reason','maxlength="500"')+'<p class="muted" data-year-copy-preview aria-live="polite">복사할 기준 연도를 선택하세요.</p>','대상 연도 생성'));
}
document.addEventListener('change',e=>{
 const f=e.target.closest?.('form[data-action="year_copy"]');if(!f)return;
 const source=Number(f.elements.year.value),p=data.modules.projects.filter(x=>x.year===source),ids=new Set(p.map(x=>x.id)),preview=f.querySelector('[data-year-copy-preview]');
 preview.textContent=p.length?source+' → '+(source+1)+'년 · 사업 '+p.length+'개, 예산 '+data.modules.budgets.filter(x=>ids.has(x.project_id)).length+'개, 성과지표 '+data.modules.metrics.filter(x=>ids.has(x.project_id)).length+'개':'복사할 기준 연도를 선택하세요.';
});
