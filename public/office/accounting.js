let accOrg='',accYear,accFrom='',accTo='';
function accountingSubmit(b,f){
  if (['expense_resolve','income_resolve'].includes(b.action)) {
    b.approvers=[b.approver1,b.approver2].filter(Boolean);
  }
  return b;
}

function renderAccounting(box){
  if (!['admin','finance'].includes(data.role)) {
    box.innerHTML='<p class="empty">관리자와 회계 담당자만 조회할 수 있습니다.</p>';
    return;
  }
  if(accOrg!==org||accYear!==fiscalYear){accOrg=org;accYear=fiscalYear;accFrom=accTo=''}
  const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const {p,e}=scopeERP();
  const projects=new Set(p.map(x=>x.id));
  const rows=data.modules.accounting.filter(x=>projects.has(x.project_id));
  const active=new Set(rows.filter(x=>['approved','pending'].includes(x.status)).map(x=>x.expense_id));
  const ready=e.filter(x=>x.status==='approved'&&!x.paid_at&&!active.has(x.id));
  const entries=rows.filter(x=>x.entry_date&&(!accFrom||x.entry_date>=accFrom)&&(!accTo||x.entry_date<=accTo))
    .sort((a,b)=>b.entry_date.localeCompare(a.entry_date));
  const total=items=>items.reduce((t,x)=>t+BigInt(x.amount),0n);
  const income=total(entries.filter(x=>!x.expense_id)), expense=total(entries)-income;
  const money=n=>n.toLocaleString('ko-KR')+'원';
  const dates='type="date" min="'+fiscalYear+'-01-01" max="'+fiscalYear+'-12-31"';
  const filters=yearProjectFilters();
  const resolve=ready.length?form('expense_resolve',
    choice('승인된 미지급 품의','expenseId',ready.map(x=>[x.id,x.expense_date+' · '+x.title+' · '+bName(x.line_id)+' · '+money(x.amount)]))+
    field('지급처','party','maxlength="100"')+approverFields(),'지출 결의 상신'):
    '<p class="muted">지출 결의를 작성할 미지급 승인 품의가 없습니다.</p>'+btn('지출 품의 작성 화면','tab','budget');
  const receive=p.length?form('income_resolve',
    '<div class="form-grid">'+choice('사업','projectId',p.map(x=>[x.id,x.code+' · '+x.name]))+
    field('수입 증빙 번호 (기관 내 고유)','receiptRef','maxlength="80"')+
    field('납입처','party','maxlength="100"')+field('수납 예정일','plannedDate',dates)+
    field('수입 과목','account','maxlength="100" placeholder="후원금 수입"')+field('재원','fund','maxlength="80"')+
    field('금액 (원)','amount','type="number" min="1" max="1000000000000"')+field('제목','title','maxlength="150"')+
    '</div>'+area('수입 내용','reason')+approverFields(),'수입 결의 상신'):
    '<p class="muted">선택한 연도에 사업을 먼저 등록해 주세요.</p>'+btn('사업 등록 화면','tab','erp');
  function settle(x) {
    const label=x.expense_id?'지급':'수납';
    if(x.entry_date)return esc(x.entry_date)+' '+label+' 완료';
    if(x.status!=='approved')return '—';
    if(today<fiscalYear+'-01-01')return '회계연도 시작 전';
    const max=today<fiscalYear+'-12-31'?today:fiscalYear+'-12-31';
    return form(x.expense_id?'expense_pay':'income_receive',
      '<input type="hidden" name="resolutionId" value="'+esc(x.doc_id)+'">'+
      (x.expense_id?'<input type="hidden" name="id" value="'+esc(x.expense_id)+'">':'')+
      field('실제 '+label+'일','settlementDate','type="date" min="'+fiscalYear+'-01-01" max="'+max+'" value="'+max+'"'),
      label+' 확인·분개');
  }
  const subject=x=>docLink(x.doc_id,x.title);
  function source(x){
    if(!x.expense_id)return esc(x.receipt_ref);
    const proposal=e.find(y=>y.id===x.expense_id);
    return proposal?docLink(proposal.doc_id,'원품의 · '+proposal.title):'—';
  }
  box.innerHTML='<section class="panel"><h2>수입·지출 결의</h2>'+filters+
    '<p class="muted">지출 품의 승인 후 별도로 결의서를 상신하세요. 결의 승인 후 실제 지급·수납을 확인하면 보통예금 계정으로 분개합니다. 송금이나 계좌 조회는 수행하지 않습니다.</p></section>'+
    boxDetails('지출 결의 작성 · '+ready.length+'건 가능',resolve)+boxDetails('수입 결의 작성',receive)+
    '<section class="panel"><h2>결의서 처리 현황</h2>'+
    table(['예정일','구분','결의서','품의 / 증빙','사업 · 거래처','과목 · 재원','금액','상태','처리'],rows.map(x=>[
      esc(x.planned_date),x.expense_id?'지출':'수입',subject(x),source(x),esc(pName(x.project_id)+' · '+x.party),
      esc(x.account+' · '+x.fund),money(x.amount),tag(x.status),settle(x)]))+
    '</section><section class="panel"><div class="row"><h2>분개장</h2><button data-acc-csv>조회 내역 CSV</button></div>'+
    '<div class="filterbar"><label>시작일<input data-acc-date="from" '+dates+' value="'+esc(accFrom)+'"></label>'+
    '<label>종료일<input data-acc-date="to" '+dates+' value="'+esc(accTo)+'"></label><button data-acc-clear>연도 전체</button></div>'+
    (accFrom&&accTo&&accFrom>accTo?'<p role="alert">종료일을 시작일 이후로 조정해 주세요.</p>':'')+
    '<div class="flat-stats"><div>수납<strong>'+money(income)+'</strong></div><div>지급<strong>'+money(expense)+
    '</strong></div><div>차변 합계<strong>'+money(income+expense)+'</strong></div><div>대변 합계<strong>'+money(income+expense)+'</strong></div></div>'+
    table(['거래일','결의서','사업','재원','거래처','차변','차변액','대변','대변액','기록자'],entries.map(x=>[
      esc(x.entry_date),subject(x),esc(pName(x.project_id)),esc(x.fund),esc(x.party),esc(x.debit),money(x.amount),esc(x.credit),money(x.amount),esc(name(x.actor_id))]))+
    '<p class="muted">거래일은 실제 지급·수납일입니다. 결의 기능 도입 전에 집행한 건은 예산 집행액에만 포함됩니다.</p></section>';
  box.querySelector('[data-export="accounting"]')?.remove();
  box.querySelector('[data-acc-clear]').onclick=()=>{accFrom=accTo='';render()};
  box.querySelectorAll('[data-acc-date]').forEach(input=>input.onchange=()=>{
    if(!input.reportValidity())return;
    if(input.dataset.accDate==='from')accFrom=input.value;else accTo=input.value;
    render();
  });
  box.querySelector('[data-acc-csv]').onclick=()=>accDownload(entries);
  box.querySelectorAll('form[data-action="expense_pay"],form[data-action="income_receive"]').forEach(f=>{
    f.addEventListener('submit',event=>{
      const x=rows.find(r=>r.doc_id===f.elements.resolutionId.value);
      if(!confirm(x.party+' · '+money(x.amount)+' · '+f.elements.settlementDate.value+'\n실제 '+(x.expense_id?'지급':'수납')+'을 확인하고 분개하시겠습니까? 기록은 취소할 수 없습니다.')){
        event.preventDefault();event.stopPropagation();
      }
    });
  });
}

function accDownload(entries){
  const rows=[['거래일','결의서 내부 ID','제목','사업','재원','거래처','차변','차변액','대변','대변액','기록자'],
    ...entries.map(x=>[x.entry_date,x.doc_id,x.title,pName(x.project_id),x.fund,x.party,x.debit,x.amount,x.credit,x.amount,name(x.actor_id)])];
  const quote=v=>'"'+String(v).replace(/^(?=\s*[=+@-])/,"'").replaceAll('"','""')+'"';
  const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='분개장_'+fiscalYear+'.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
