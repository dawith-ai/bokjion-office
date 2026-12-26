let accOrg='',accYear,accFrom='',accTo='';
function accountingSubmit(b,f){
  if (['expense_resolve','income_resolve'].includes(b.action)) {
    b.approvers=approversOf(b);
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
  const resolve=!orgModuleOn('accounting')&&!ready.length?moduleOffNote:ready.length?form('expense_resolve',
    choice('승인된 미지급 품의','expenseId',ready.map(x=>[x.id,x.expense_date+' · '+x.title+' · '+bName(x.line_id)+' · '+money(x.amount)]))+
    partyField('지급처')+fileBox('영수증·세금계산서 붙이기 (선택)','아직 받지 않았으면 결재가 끝난 뒤 이 결의서를 열어 붙일 수 있습니다.')+approverFields(),'지출 결의 결재 요청'):
    '<p class="muted">지출 결의를 작성할 미지급 승인 품의가 없습니다.</p>'+btn('지출 품의 작성 화면','tab','budget');
  const receive=!orgModuleOn('accounting')?moduleOffNote:p.length?form('income_resolve',
    '<div class="form-grid">'+choice('사업','projectId',p.map(x=>[x.id,x.code+' · '+x.name]))+
    field('수입 증빙 번호 (기관 내 고유)','receiptRef','maxlength="80"')+
    partyField('납입처')+field('수납 예정일','plannedDate',dates)+
    field('수입 과목','account','maxlength="100" placeholder="후원금 수입"')+field('재원','fund','maxlength="80"')+
    field('금액 (원)','amount','type="number" min="1" max="1000000000000"')+field('제목','title','maxlength="150"')+
    '</div>'+area('수입 내용','reason')+fileBox('입금 증빙 붙이기 (선택)','입금 내역, 보조금 교부 통지서 같은 서류입니다.')+approverFields(),'수입 결의 결재 요청'):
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
      field('실제 '+label+'일','settlementDate','type="date" min="'+fiscalYear+'-01-01" max="'+max+'" value="'+max+'"')+bankPick(x),
      label+' 확인·분개');
  }
  const subject=x=>docLink(x.doc_id,x.title);
  function source(x){
    if(!x.expense_id)return esc(x.receipt_ref);
    const proposal=e.find(y=>y.id===x.expense_id);
    return proposal?docLink(proposal.doc_id,'원품의 · '+proposal.title):'—';
  }
  box.innerHTML='<section class="panel"><h2>수입·지출 결의</h2>'+filters+
    '<p class="muted">지출 품의 승인 후 별도로 결의서를 올리세요. 결의 승인 후 실제 지급·수납을 확인하면 보통예금 계정으로 분개합니다. 송금이나 계좌 조회는 수행하지 않습니다.</p></section>'+
    boxDetails('지출 결의 작성 · '+ready.length+'건 가능',resolve)+boxDetails('수입 결의 작성',receive)+
    '<section class="panel"><h2>결의서 처리 현황</h2>'+
    table(['예정일','구분','결의서','품의 / 증빙','사업 · 거래처','과목 · 재원','금액','상태','처리'],rows.map(x=>[
      esc(x.planned_date),x.expense_id?'지출':'수입',subject(x),source(x),esc(pName(x.project_id)+' · '+x.party),
      esc(x.account+' · '+x.fund),money(x.amount),tag(x.status),settle(x)]))+
    '</section>'+ledgerSection()+accReportUI()+'<section class="panel"><div class="row"><h2>분개장</h2><button data-acc-csv>조회 내역 CSV</button></div>'+
    '<div class="filterbar"><label>시작일<input data-acc-date="from" '+dates+' value="'+esc(accFrom)+'"></label>'+
    '<label>종료일<input data-acc-date="to" '+dates+' value="'+esc(accTo)+'"></label><button data-acc-clear>연도 전체</button></div>'+
    (accFrom&&accTo&&accFrom>accTo?'<p role="alert">종료일을 시작일 이후로 조정해 주세요.</p>':'')+
    '<div class="flat-stats"><div>수납<strong>'+money(income)+'</strong></div><div>지급<strong>'+money(expense)+
    '</strong></div><div>차변 합계<strong>'+money(income+expense)+'</strong></div><div>대변 합계<strong>'+money(income+expense)+'</strong></div></div>'+
    table(['거래일','결의서','사업','재원','거래처','차변','차변액','대변','대변액','기록자'],entries.map(x=>[
      esc(x.entry_date),subject(x),esc(pName(x.project_id)),esc(x.fund),esc(x.party),esc(x.debit),money(x.amount),esc(x.credit),money(x.amount),esc(name(x.actor_id))]))+
    '<p class="muted">거래일은 실제 지급·수납일입니다. 결의 기능 도입 전에 집행한 건은 예산 집행액에만 포함됩니다.</p></section>';
  void Promise.resolve().then(ledgerLoad);
  box.querySelector('[data-export="accounting"]')?.remove();
  box.querySelector('[data-acc-clear]').onclick=()=>{accFrom=accTo='';render()};
  box.querySelectorAll('[data-acc-date]').forEach(input=>input.onchange=()=>{
    if(!input.reportValidity())return;
    if(input.dataset.accDate==='from')accFrom=input.value;else accTo=input.value;
    render();
  });
  box.querySelector('[data-acc-csv]').onclick=()=>accDownload(entries);
  box.querySelector('[data-acc-report-query]').onclick=()=>accQueryReport(box);
  box.querySelector('[data-acc-report-month]').onchange=()=>{
    const target=box.querySelector('[data-acc-report-result]');
    accReportSnapshots.delete(target);target.textContent='조회 기간이 변경되었습니다. 보고서를 다시 조회해 주세요.';
  };
  box.querySelectorAll('form[data-action="expense_pay"],form[data-action="income_receive"]').forEach(f=>{
    f.addEventListener('submit',event=>{
      const x=rows.find(r=>r.doc_id===f.elements.resolutionId.value);
      if(!confirm(x.party+' · '+money(x.amount)+' · '+f.elements.settlementDate.value+(f.elements.bankId?.value?' · '+bankName(f.elements.bankId.value):'')+'\n실제 '+(x.expense_id?'지급':'수납')+'을 확인하고 장부에 적을까요? 적은 뒤에는 고칠 수 없으니 날짜와 통장을 다시 봐 주세요.')){
        event.preventDefault();event.stopPropagation();
      }
    });
  });
}

function accDownload(entries){
  const rows=[['거래일','등록번호','결의서 내부 ID','제목','사업','재원','거래처','차변','차변액','대변','대변액','기록자'],
    ...entries.map(x=>[x.entry_date,x.registration_number?docNo(x.registration_number).replace(/\u00a0/g,' '):'',x.doc_id,x.title,pName(x.project_id),x.fund,x.party,x.debit,x.amount,x.credit,x.amount,name(x.actor_id)])];
  const quote=v=>'"'+String(v??'').replace(/^(?=[\s\uFEFF]*[=+@-]|[\t\r\n])/,"'").replaceAll('"','""')+'"';
  const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='분개장_'+fiscalYear+'.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

const accReportSnapshots=new WeakMap();
const accReportMoney=v=>BigInt(v||'0').toLocaleString('ko-KR')+'원';
function accReportUI(){
  return '<section class="panel"><div class="row"><h2>수입·지출 보고서</h2></div>'+
    '<p class="muted">선택한 회계연도와 사업의 확정된 지급⁠·⁠수납 전체를 조회합니다. 월별 합계, 재원별⁠·⁠과목별 집계, 계정별 차변⁠·⁠대변 및 전체 분개장 CSV를 제공합니다.</p>'+
    '<div class="filterbar"><label>집계 기간<select data-acc-report-month><option value="0">연도 전체</option>'+
    Array.from({length:12},(_,i)=>'<option value="'+(i+1)+'">'+(i+1)+'월</option>').join('')+
    '</select></label><button type="button" data-acc-report-query class="primary">보고서 조회</button></div>'+
    '<div data-acc-report-result aria-live="polite"><p class="muted">조회 후 보고서를 내려받을 수 있습니다.</p></div></section>';
}
async function accQueryReport(box){
  if(busy)return;
  const button=box.querySelector('[data-acc-report-query]'),target=box.querySelector('[data-acc-report-result]'),select=box.querySelector('[data-acc-report-month]');
  button.disabled=true;select.disabled=true;
  target.textContent='전체 기간의 회계 자료를 조회하고 있습니다.';
  accReportSnapshots.delete(target);
  const requestedOrg=org, requestedYear=fiscalYear, requestedProject=projectFilter, month=Number(select.value);
  try {
    const snapshot=await api({action:'accounting_report',year:requestedYear,month,projectId:requestedProject});
    if(!target.isConnected||org!==requestedOrg||fiscalYear!==requestedYear||projectFilter!==requestedProject||tab!=='accounting')return;
    accReportSnapshots.set(target,{snapshot,page:0});
    accRenderReport(target);
  } catch(e) {
    if(target.isConnected)target.textContent=e.message;
  } finally {
    button.disabled=false;select.disabled=false;
  }
}
function accRenderReport(target){
  const state=accReportSnapshots.get(target);if(!state)return;
  const s=state.snapshot,range=100,n=s.ledger.length,start=state.page*range,rows=s.ledger.slice(start,start+range),money=accReportMoney;
  const totals=t=>[esc(t.count),money(t.income),money(t.expense),money(t.net)];
  target.innerHTML='<p class="muted">조회 기준 '+esc(date(s.generated_at))+' · '+esc(s.start)+' ~ '+esc(s.end)+' · '+esc(s.total.count)+'건</p>'+
    '<div class="flat-stats"><div>수입<strong>'+money(s.total.income)+'</strong></div><div>지출<strong>'+money(s.total.expense)+'</strong></div><div>순수입·지출 차액<strong>'+money(s.total.net)+'</strong></div><div>차변 / 대변<strong>'+money(s.total.debit)+' / <wbr>'+money(s.total.credit)+'</strong></div></div>'+
    (s.legacy.count?'<p class="notice">결의 기능 도입 전에 집행한 '+esc(s.legacy.count)+'건 ('+money(s.legacy.amount)+')은 분개 원장이 없어 보고서 합계에 포함되지 않습니다. 기존 집행 원장과 대조해 주세요.</p>':'')+
    '<div class="row"><h3>월별 합계</h3><button type="button" data-acc-report-export="months">월별 CSV</button></div>'+
    table(['월','거래(건)','수입','지출','차액'],s.months.map(r=>[esc(r.month),...totals(r)]))+
    '<div class="row"><h3>사업·재원·과목별 합계</h3><button type="button" data-acc-report-export="groups">집계 CSV</button></div>'+
    table(['사업','재원','과목','거래(건)','수입','지출','차액'],s.groups.map(r=>[esc(r.project_code+' '+r.project_name),esc(r.fund),esc(r.account),...totals(r)]))+
    '<div class="row"><h3>계정별 합계</h3><button type="button" data-acc-report-export="accounts">계정별 CSV</button></div>'+
    table(['계정','차변','대변','차변−대변'],s.accounts.map(r=>[esc(r.account),money(r.debit),money(r.credit),money(r.netDebit)]))+
    '<div class="row"><h3>기간 분개장</h3><button type="button" data-acc-report-export="ledger">전체 분개장 CSV</button></div>'+
    '<p class="muted">'+(n?(start+1)+'–'+Math.min(start+range,n)+' / ':'')+n+'건</p>'+
    table(['거래일','등록번호','결의서','사업','재원','과목','거래처','차변','대변','금액','기록자'],rows.map(r=>[
      esc(r.entry_date),esc(r.registration_number?docNo(r.registration_number):'미부여'),docLink(r.doc_id,r.title),esc(r.project_code+' '+r.project_name),esc(r.fund),esc(r.account),esc(r.party),esc(r.debit),esc(r.credit),money(r.amount),esc(r.actor)]))+
    (n>range?'<div class="actions"><button type="button" data-acc-report-page="-1" '+(!state.page?'disabled':'')+'>이전</button><button type="button" data-acc-report-page="1" '+(start+range>=n?'disabled':'')+'>다음</button></div>':'')+
    '<p class="muted">차액은 선택 기간의 순수입·지출 또는 계정의 변동액입니다. 기초잔액이나 실제 계좌 잔고를 뜻하지 않습니다. 세무 신고·결산 확정용 재무제표는 아닙니다.</p>';
  target.querySelectorAll('[data-acc-report-page]').forEach(b=>b.onclick=()=>{state.page+=Number(b.dataset.accReportPage);accRenderReport(target)});
  target.querySelectorAll('[data-acc-report-export]').forEach(b=>b.onclick=()=>accDownloadReport(s,b.dataset.accReportExport));
}
function accReportCsv(s,type){
  const money=v=>BigInt(v||'0');
  const t=r=>[r.count,money(r.income),money(r.expense),money(r.net)];
  let header,lines;
  if(type==='months'){
    header=['월','거래(건)','수입','지출','차액'];
    lines=s.months.map(r=>[r.month,...t(r)]);
  }else if(type==='groups'){
    header=['사업코드','사업명','재원','과목','거래(건)','수입','지출','차액'];
    lines=s.groups.map(r=>[r.project_code,r.project_name,r.fund,r.account,...t(r)]);
  }else if(type==='accounts'){
    header=['계정','차변','대변','차변−대변'];
    lines=s.accounts.map(r=>[r.account,money(r.debit),money(r.credit),money(r.netDebit)]);
  }else{
    header=['거래일','등록번호','결의서 내부 ID','제목','사업코드','사업명','재원','과목','거래처','차변','차변액','대변','대변액','기록자'];
    lines=s.ledger.map(r=>[r.entry_date,r.registration_number?docNo(r.registration_number).replace(/\u00a0/g,' '):'',r.doc_id,r.title,r.project_code,r.project_name,r.fund,r.account,r.party,r.debit,money(r.amount),r.credit,money(r.amount),r.actor]);
  }
  const safe=v=>{
    let value=String(v??'');
    // Text is escaped against spreadsheet formulas; long exact integers are
    // marked as text to prevent Excel's 15-digit number truncation.
    if(typeof v==='string'&&(/^[\s\uFEFF]*[=+@-]/.test(value)||/^[\t\r\n]/.test(value)))value="'"+value;
    if(typeof v==='bigint'&&value.replace('-','').length>15)value="'"+value;
    return '"'+value.replaceAll('"','""')+'"';
  };
  return '\ufeff'+[['조회 시작','조회 종료','조회 시각(UTC)',...header],...lines.map(r=>[s.start,s.end,s.generated_at,...r])].map(r=>r.map(safe).join(',')).join('\r\n');
}
function accDownloadReport(s,type){
  const url=URL.createObjectURL(new Blob([accReportCsv(s,type)],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='복지온_회계_'+type+'_'+s.start+'_'+s.end+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
