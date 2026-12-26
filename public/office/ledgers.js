/* 회계 장부: 현금출납부, 총계정원장, 세입세출 결산. 계산은 서버가 하고 여기서는 그리고 내보낸다. */
const ledgerKinds={cash:'현금출납부',ledger:'총계정원장',settlement:'세입세출 결산'};
const ledgerCarry='전년도 이월금';
let ledgerKind='cash',ledgerMonth=null,ledgerFund='',ledgerData=null,ledgerTurn=0;
const won=v=>BigInt(v||'0').toLocaleString('ko-KR');
const ledgerPeriod=r=>r.year+'년 '+(r.month?r.month+'월':'1월 ~ 12월');
function ledgerSection(){
 // 회계연도를 바꾸면 그 해의 지금 달(지난 해는 전체)을 먼저 보여 준다.
 if(ledgerData&&(ledgerData.org!==org||ledgerData.year!==fiscalYear)){ledgerData=null;ledgerMonth=null;ledgerFund=''}
 ledgerMonth??=fiscalYear===Number(koreaToday().slice(0,4))?Number(koreaToday().slice(5,7)):0;
 return '<section class="panel" data-ledger><h2>회계 장부</h2><p class="muted">지급·수납을 확인한 기록으로 장부를 만듭니다. '+fiscalYear+'년 기관 전체 자료이며, 위에서 고른 사업과는 관계없습니다.</p>'+
  '<div class="subtabs" role="group" aria-label="장부 종류">'+Object.entries({...ledgerKinds,...bookKinds}).map(([k,v])=>'<button type="button" data-ledger-kind="'+k+'" aria-pressed="'+(k===ledgerKind)+'">'+v+'</button>').join('')+'</div>'+
  '<div class="filterbar"><label>기간<select data-ledger-month>'+orgOption(0,'한 해 전체',!ledgerMonth)+Array.from({length:12},(_,i)=>orgOption(i+1,(i+1)+'월',i+1===ledgerMonth)).join('')+'</select></label><label>재원<select data-ledger-fund><option value="">전체 재원</option></select></label>'+
  '<button type="button" data-ledger-print>인쇄·PDF</button><button type="button" data-ledger-xlsx>엑셀 저장</button></div>'+
  '<div data-ledger-note></div><div data-ledger-result aria-live="polite" aria-busy="true"><p class="muted">장부를 불러오는 중입니다.</p></div></section>'+
  boxDetails(ledgerCarry+' 넣기','<div data-ledger-openings><p class="muted">불러오는 중입니다.</p></div>')+
  boxDetails('세입 예산 넣기','<div data-ledger-income><p class="muted">불러오는 중입니다.</p></div>')+treasurySection();
}
async function ledgerLoad(){
 const box=main.querySelector('[data-ledger]');if(!box)return;
 const turn=++ledgerTurn,forOrg=org,year=fiscalYear;
 try{
  const r=await api({action:'ledger_report',year,month:ledgerMonth,fund:ledgerFund});
  if(turn!==ledgerTurn||org!==forOrg||!box.isConnected)return;
  ledgerData={...r,org:forOrg};ledgerPaint(box);
 }catch(e){if(turn===ledgerTurn&&box.isConnected){ledgerData=null;box.querySelector('[data-ledger-result]').innerHTML='<p class="notice">'+esc(e.message)+'</p>'+btn('다시 불러오기','ledger-retry','1')}}
}
function ledgerPaint(box){
 const r=ledgerData,fund=box.querySelector('[data-ledger-fund]'),target=box.querySelector('[data-ledger-result]');
 const extra=!!bookKinds[ledgerKind];fund.disabled=extra;box.querySelector('[data-ledger-month]').disabled=extra&&bookKinds[ledgerKind].yearly;
 fund.innerHTML=orgOption('','전체 재원',!ledgerFund)+r.funds.map(x=>orgOption(x,x,x===ledgerFund)).join('');
 if(extra)void bookLoad(box);else{target.innerHTML=ledgerSheet(r,ledgerKind);target.setAttribute('aria-busy','false')}
 box.querySelector('[data-ledger-note]').innerHTML=extra?'':ledgerNote(r);
 const openings=main.querySelector('[data-ledger-openings]'),income=main.querySelector('[data-ledger-income]');
 // 넣던 값이 지워지지 않게 화면을 새로 그렸을 때만 입력 칸을 만든다.
 if(!openings.dataset.ready){openings.innerHTML=orgModuleOn('accounting')?ledgerOpeningForm(r):moduleOffNote;openings.dataset.ready='1'}
 if(!income.dataset.ready){income.innerHTML=orgModuleOn('accounting')?ledgerIncomeForm(r):moduleOffNote;income.dataset.ready='1'}
}
function ledgerNote(r){
 const saved=new Map(r.openings.map(x=>[x.fund,x.amount])),gap=r.lastYear.filter(x=>BigInt(x.amount)>0n&&!saved.has(x.fund));
 return (r.cash.rows.some(e=>e.legacy)?'<p class="muted">결의서 없이 집행한 지출도 장부에 넣었습니다. 아래 회계 보고서는 이 지출을 빼므로 합계가 다릅니다.</p>':'')+(!gap.length?'':'<p class="notice">'+r.year+'년 '+ledgerCarry+'을 아직 넣지 않은 재원이 있습니다. '+(r.year-1)+'년 장부로 계산한 잔액은 '+gap.map(x=>esc(x.fund)+' '+won(x.amount)+'원').join(', ')+'입니다. 통장 잔액과 맞는지 보고 아래 "'+ledgerCarry+' 넣기"에서 저장하세요. 이월금이 없거나 수입 결의로 이미 올린 재원은 0을 넣으면 됩니다.</p>');
}
const ledgerTable=(heads,rows,foot='')=>'<div class="table-scroll" tabindex="0" role="region" aria-label="장부 표"><table class="ds-table book"><thead><tr>'+heads.map(([h,num])=>'<th scope="col"'+(num?' class="num"':'')+'>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(([cells,kind])=>'<tr'+(kind?' class="'+kind+'"':'')+'>'+cells.map((x,i)=>'<td'+(heads[i][1]?' class="num"':'')+'>'+x+'</td>').join('')+'</tr>').join('')+'</tbody>'+foot+'</table></div>';
const bookDay=x=>Number(x.slice(5,7))+'.\u00a0'+Number(x.slice(8))+'.';
const bookText=e=>esc(e.title)+'<small>'+esc([e.fund,e.account,e.party].filter(Boolean).join(' · '))+(e.legacy?' · 결의서 없이 집행':'')+(e.paid_on&&e.paid_on!==e.date?' · 실제 지급일 '+e.paid_on:'')+'</small>';
function ledgerSheet(r,kind){
 const head='<div class="book-head">'+sheetOrg()+'<h3>'+ledgerKinds[kind]+'</h3><p>'+esc(kind==='settlement'&&r.month?r.year+'년 1월 ~ '+r.month+'월':ledgerPeriod(r))+(r.fund?' · '+esc(r.fund):' · 전체 재원')+' · 단위: 원</p></div>';
 const body={cash:ledgerCash,ledger:ledgerAccounts,settlement:ledgerSettlement}[kind](r);
 return '<article class="doc-print-sheet book-sheet">'+head+body+'<p class="ds-fine">조회 '+esc(date(r.generated_at))+'</p></article>';
}
// 한 해 전체는 달마다 월계와 누계를 넣는다.
function ledgerCash(r){
 const rows=[[['','이월','','',won(r.cash.opening)],'sum']];
 for(const m of r.cash.months){
  const own=r.cash.rows.filter(e=>e.date.startsWith(m.month));if(!own.length&&!r.month)continue;
  rows.push(...own.map(e=>[[bookDay(e.date),bookText(e),e.type==='income'?won(e.amount):'',e.type==='expense'?won(e.amount):'',won(e.balance)]]),
   [['',Number(m.month.slice(5))+'월 합계',won(m.income),won(m.expense),''],'sum'],[['','1월부터 누계',won(m.sumIncome),won(m.sumExpense),won(m.balance)],'sum']);
 }
 return (r.cash.rows.length?'':'<p class="empty">이 기간에 지급하거나 수납한 기록이 없습니다.</p>')+ledgerTable([['날짜'],['적요'],['수입',1],['지출',1],['잔액',1]],rows);
}
function ledgerAccounts(r){
 return r.ledger.map(a=>'<h4>'+esc(a.account)+' <small>'+({bank:'자산',income:'수입 과목',expense:'지출 과목'}[a.type])+'</small></h4>'+
  ledgerTable([['날짜'],['적요'],['차변',1],['대변',1],['잔액',1]],[[['',a.type==='bank'?'이월':'지난달까지','','',won(a.opening)],'sum'],
   ...a.items.map(x=>{const e=r.cash.rows[x.row];return [[bookDay(e.date),bookText(e),x.debit==='0'?'':won(x.debit),x.credit==='0'?'':won(x.credit),won(x.balance)]]}),
   [['','합계',won(a.debit),won(a.credit),won(a.closing)],'sum']])).join('');
}
function ledgerSettlement(r){
 const s=r.settlement,part=(title,x,left)=>'<h4>'+title+'</h4>'+ledgerTable([['재원'],['과목'],['예산액',1],['결산액',1],[left,1]],
  [...x.rows.map(y=>[[esc(y.fund),esc(y.account),won(y.budget),won(y.actual),won(y.left)]]),[['합계','',won(x.total.budget),won(x.total.actual),won(x.total.left)],'sum']]);
 return part('세입',s.income,'증감')+part('세출',s.expense,'남은 예산')+'<div class="ds-figures">'+[['세입 결산액',s.income.total.actual],['세출 결산액',s.expense.total.actual],['차인잔액',s.left]].map(([k,v])=>'<div><small>'+k+'</small><strong>'+won(v)+'</strong></div>').join('')+'</div>'+
  '<p class="ds-fine">차인잔액은 세입에서 세출을 뺀 돈입니다. 통장 잔액과 맞는지 확인하세요. 관·항·목으로 나눈 결산서는 위의 "법정 결산서"에 있습니다.</p>';
}
function ledgerWorkbook(r){
 const n=v=>{const x=Number(v);return Number.isSafeInteger(x)?x:String(v)},no=e=>e.registration_number?docNo(e.registration_number).replace(/\u00a0/g,' '):'';
 const text=e=>[e.date,no(e),e.title,e.project,e.fund,e.account,e.party+(e.legacy?'(결의서 없이 집행)':'')+(e.paid_on&&e.paid_on!==e.date?'(실제 지급일 '+e.paid_on+')':'')];
 const cash=[['날짜','문서번호','적요','사업','재원','과목','거래처','수입','지출','잔액'],['','','이월','','','','','','',n(r.cash.opening)],
  ...r.cash.rows.map(e=>[...text(e),e.type==='income'?n(e.amount):'',e.type==='expense'?n(e.amount):'',n(e.balance)])];
 const months=[['월','수입','지출','수입 누계','지출 누계','잔액'],...r.cash.months.map(m=>[m.month,n(m.income),n(m.expense),n(m.sumIncome),n(m.sumExpense),n(m.balance)])];
 const books=[['계정','날짜','문서번호','적요','사업','재원','과목','거래처','차변','대변','잔액'],...r.ledger.flatMap(a=>[[a.account,'','','이월','','','','','','',n(a.opening)],...a.items.map(x=>[a.account,...text(r.cash.rows[x.row]),n(x.debit),n(x.credit),n(x.balance)])])];
 const settle=[['구분','재원','과목','예산액','결산액','증감·남은 예산'],...[['세입',r.settlement.income],['세출',r.settlement.expense]].flatMap(([k,x])=>[...x.rows.map(y=>[k,y.fund,y.account,n(y.budget),n(y.actual),n(y.left)]),[k+' 합계','','',n(x.total.budget),n(x.total.actual),n(x.total.left)]]),['차인잔액','','','',n(r.settlement.left),'']];
 return [{name:'현금출납부',rows:cash,widths:[12,15,30,18,12,20,18,14,14,14]},{name:'월별 합계',rows:months,widths:[10,14,14,14,14,14]},{name:'총계정원장',rows:books,widths:[18,12,15,30,18,12,20,18,14,14,14]},{name:'세입세출 결산',rows:settle,widths:[12,14,24,14,14,16]}];
}
async function ledgerExcel(){
 if(!ledgerData)return;const r=ledgerData;
 try{saveFile('회계장부_'+r.year+(r.month?'-'+String(r.month).padStart(2,'0'):'')+(r.fund?'_'+r.fund.replace(/[\\/:*?"<>|]/g,'_'):'')+'.xlsx',await XlsxLite.write(ledgerWorkbook(r)),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}catch(e){say(e.message)}
}
function saveFile(filename,body,type){
 const url=URL.createObjectURL(new Blob([body],{type})),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

// ---- 이월금과 세입 예산 ----
const ledgerAmount=(n,value,label)=>'<label>'+label+'<input name="amount'+n+'" type="number" inputmode="numeric" step="1" min="-1000000000000" max="1000000000000" value="'+esc(value??'')+'"></label>';
function ledgerOpeningForm(r){
 const saved=new Map(r.openings.map(x=>[x.fund,x.amount])),last=new Map(r.lastYear.map(x=>[x.fund,x.amount]));
 const funds=[...new Set([...r.funds,...last.keys()])];
 return '<p>'+r.year+'년을 시작할 때 통장에 있던 돈을 재원별로 넣습니다. 해 중간에 복지온을 시작했으면 시작한 날의 잔액을 넣으세요. 비워 두면 저장하지 않습니다. 통장을 등록했으면 "통장 관리"의 통장 이월금도 넣어 합계를 맞추세요.</p>'+
  '<form class="workform" data-action="ledger_opening_save" data-year="'+r.year+'" data-before="'+esc(JSON.stringify(r.openings))+'">'+
  [...funds,'',''].map((f,i)=>'<div class="book-row"><label>재원<input name="fund'+i+'" maxlength="80" value="'+esc(f)+'"'+(f?' readonly':' placeholder="예: 보조금"')+'></label>'+ledgerAmount(i,saved.get(f),'이월금 (원)')+(last.has(f)?'<p class="muted" data-ledger-last="'+i+'" data-amount="'+last.get(f)+'">'+(r.year-1)+'년 장부로 계산한 잔액 '+won(last.get(f))+'원</p>':'')+'</div>').join('')+
  '<p class="muted">이월금을 수입 결의로 이미 올렸다면 여기에는 0을 넣으세요. 금액을 또 넣으면 두 번 더해집니다.</p><div class="actions">'+([...last].some(([f,v])=>BigInt(v)>0n&&!saved.has(f))?'<button type="button" data-ledger-fill>빈 칸을 '+(r.year-1)+'년 장부 잔액으로 채우기</button>':'')+'<button class="primary">이월금 저장</button></div></form>';
}
function ledgerIncomeForm(r){
 const key=x=>JSON.stringify([x.fund,x.account]),known=new Set(r.incomeBudgets.map(key));
 // 예산을 안 넣은 채 들어온 수입과 이월금도 줄을 미리 만들어 둔다.
 const rows=[...r.incomeBudgets,...(r.fund?[]:r.settlement.income.rows.filter(x=>!known.has(key(x))).map(x=>({fund:x.fund,account:x.account}))),...Array(4).fill({fund:'',account:''})];
 return '<p>재원과 과목마다 한 해에 들어올 돈을 넣으면 결산에서 예산과 견줍니다. 금액을 비우면 그 줄은 저장하지 않습니다.</p>'+
  '<form class="workform" data-action="income_budget_save" data-year="'+r.year+'" data-before="'+esc(JSON.stringify(r.incomeBudgets))+'">'+rows.map((x,i)=>'<div class="book-row"><label>재원<input name="fund'+i+'" maxlength="80" value="'+esc(x.fund)+'"'+(x.fund?'':' placeholder="예: 후원금"')+'></label><label>과목<input name="account'+i+'" maxlength="100" value="'+esc(x.account)+'"'+(x.account?'':' placeholder="예: 후원금 수입"')+'></label>'+ledgerAmount(i,x.amount,'예산 (원)').replace('min="-1000000000000"','min="0"')+'</div>').join('')+
  '<div class="actions"><button class="primary">세입 예산 저장</button></div></form>';
}
function ledgerSubmit(b,form){
 const opening=b.action==='ledger_opening_save';if(!opening&&b.action!=='income_budget_save')return false;
 const rows=[];
 for(let i=0;'fund'+i in b;i++){
  const fund=b['fund'+i].trim(),account=(b['account'+i]||'').trim(),amount=b['amount'+i];if(amount==='')continue;
  if(!fund||!opening&&!account){say(opening?'금액을 넣은 줄의 재원을 적으세요.':'금액을 넣은 줄의 재원과 과목을 적으세요.');return true}
  rows.push(opening?{fund,amount}:{fund,account,amount});
 }
 const other=main.querySelector('form[data-action='+(opening?'income_budget_save':'ledger_opening_save')+']');
 if(other&&[...other.querySelectorAll('input')].some(x=>x.value!==x.defaultValue)&&!confirm((opening?'세입 예산':ledgerCarry)+'에 저장하지 않은 내용이 있습니다. 지금 저장하면 그 내용은 지워집니다. 계속할까요?'))return true;
 action({action:b.action,year:Number(form.dataset.year),rows,before:JSON.parse(form.dataset.before)});
 return true;
}
document.addEventListener('change',e=>{
 const d=e.target.dataset;if(!d)return;
 if('ledgerMonth'in d)ledgerMonth=Number(e.target.value);else if('ledgerFund'in d)ledgerFund=e.target.value;else return;
 main.querySelector('[data-ledger-result]').setAttribute('aria-busy','true');void ledgerLoad();
});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
 if(d.ledgerKind){ledgerKind=d.ledgerKind;for(const x of main.querySelectorAll('[data-ledger-kind]'))x.setAttribute('aria-pressed',String(x===b));if(ledgerData)ledgerPaint(main.querySelector('[data-ledger]'))}
 else if('ledgerRetry'in d)void ledgerLoad();
 else if('ledgerPrint'in d){if(ledgerData&&main.querySelector('[data-ledger-result] .doc-print-sheet'))printDawithDocument();else say('인쇄할 장부가 아직 없습니다.')}
 else if('ledgerXlsx'in d)void(bookKinds[ledgerKind]?bookExcel():ledgerExcel());
 else if('ledgerFill'in d){for(const x of b.form.querySelectorAll('[data-ledger-last]')){const input=b.form.elements['amount'+x.dataset.ledgerLast];if(!input.value&&Number(x.dataset.amount)>0)input.value=x.dataset.amount}say('저장을 눌러야 반영됩니다.')}
});
