/* 통장별 출납, 법정 결산 서류, 통장·거래처 관리, 회계 월 마감. 표는 장부(ledgers.js)와 같은 자리에 그린다. */
const bookKinds={
 bank:{name:'통장별 출납',from:'bank_report',draw:r=>bankSheet(r)},
 deposit:{name:'현금·예금 명세서',from:'bank_report',draw:r=>depositSheet(r)},
 statutory:{name:'법정 결산서',from:'statutory_report',yearly:true,draw:r=>statutorySheet(r)},
 gift:{name:'후원금 보고서',from:'statutory_report',yearly:true,draw:r=>giftSheet(r)},
 moved:{name:'과목 전용조서',from:'statutory_report',yearly:true,draw:r=>movedSheet(r)},
};
for(const k of Object.keys(bookKinds))bookKinds[k].toString=()=>bookKinds[k].name;
let bookData=null,bookTurn=0,partyEdit=null;
const openBanks=()=>(data.treasury?.banks||[]).filter(x=>!x.closed);
const bankName=id=>data.treasury?.banks.find(x=>x.id===id)?.name||'';
const bankLabel=x=>x.name+(x.number?' ('+[x.bank,x.number].filter(Boolean).join(' ')+')':'');
const optionalField=(label,n,value='',attrs='')=>'<label>'+label+'<input name="'+n+'" value="'+esc(value)+'" '+attrs+'></label>';
// 거래처 칸: 등록한 거래처와 전에 쓴 이름을 함께 보여 준다.
function partyField(label){
 const names=[...new Set([...(data.treasury?.parties||[]).filter(x=>!x.hidden).map(x=>x.name),...data.modules.accounting.map(x=>x.party)])].filter(Boolean),id='parties-'+(label==='지급처'?'out':'in');
 return field(label,'party','maxlength="100" list="'+id+'" autocomplete="off"')+'<datalist id="'+id+'">'+names.map(x=>'<option value="'+esc(x)+'"></option>').join('')+'</datalist>';
}
// 재원이 맞는 통장을 먼저 고른다. 맞는 것이 없고 통장이 여럿이면 직접 고르게 둔다.
function bankPick(x){
 const banks=openBanks(),p=(data.treasury?.parties||[]).find(y=>y.name===x.party),own=banks.filter(y=>y.fund===x.fund),picked=own.length===1?own[0].id:banks.length===1?banks[0].id:'';
 return (banks.length?choice(x.expense_id?'나간 통장':'들어온 통장','bankId',banks.map(y=>[y.id,bankLabel(y)]),true,picked):'')+
  (x.expense_id&&p?.number?'<p class="muted">받는 계좌: '+esc([p.bank,p.number,p.holder].filter(Boolean).join(' '))+'</p>':'');
}

async function bookLoad(box){
 const kind=bookKinds[ledgerKind],target=box.querySelector('[data-ledger-result]'),year=fiscalYear,month=kind.yearly?0:ledgerMonth,key=[org,kind.from,year,month,ledgerData.generated_at].join('|');
 const show=()=>{target.innerHTML=kind.draw(bookData.r);target.setAttribute('aria-busy','false')};
 if(bookData?.key===key){show();return}
 const turn=++bookTurn,asked=ledgerKind;target.setAttribute('aria-busy','true');target.innerHTML='<p class="muted">불러오는 중입니다.</p>';
 try{const r=await api({action:kind.from,year,month});if(turn!==bookTurn||asked!==ledgerKind||!box.isConnected)return;bookData={key,r,from:kind.from};show()}
 catch(e){if(turn===bookTurn&&asked===ledgerKind&&box.isConnected)target.innerHTML='<p class="notice">'+esc(e.message)+'</p>'+btn('다시 불러오기','ledger-retry','1')}
}
const bookSheet=(title,sub,body,fine='')=>'<article class="doc-print-sheet book-sheet"><div class="book-head">'+sheetOrg()+'<h3>'+title+'</h3><p>'+esc(sub)+' · 단위: 원</p></div>'+body+'<p class="ds-fine">'+(fine?fine+'<br>':'')+'조회 '+esc(date(bookData.r.generated_at))+'</p></article>';
const signed=v=>BigInt(v)<0n?won(String(-BigInt(v))):won(v);
const lastDay=r=>{const end=new Date(Date.UTC(r.year,r.month||12,0)),now=new Date(koreaToday()+'T00:00:00Z'),d=end>now&&r.year===now.getUTCFullYear()?now:end;return d.getUTCFullYear()+'년 '+(d.getUTCMonth()+1)+'월 '+d.getUTCDate()+'일 현재'};

// ---- 통장별 출납 ----
const bankGap=r=>BigInt(r.gap)===0n?'<p class="ok-note">통장 잔액을 모두 더한 돈이 장부 잔액과 같습니다.</p>':'<p class="notice">통장 잔액의 합 '+won(r.total)+'원이 장부 잔액 '+won(r.book)+'원보다 '+signed(r.gap)+'원 '+(BigInt(r.gap)>0n?'많습니다':'적습니다')+'. '+(r.unassignedCount?'통장을 정하지 않은 거래가 올해 '+r.unassignedCount+'건 있습니다. ':'')+(r.banks.some(x=>x.start_of_year===null)?'통장 이월금을 넣지 않은 통장이 있습니다. ':'')+'통장 이월금과 재원별 전년도 이월금이 맞는지도 보세요.</p>';
function bankSheet(r){
 if(!r.banks.length)return '<p class="empty">아직 등록한 통장이 없습니다. 아래 "통장 관리"에서 통장을 넣으면 통장마다 들어오고 나간 돈을 볼 수 있습니다.</p>';
 const loose=r.unassigned.length?'<section class="book-loose"><h3>통장을 정하지 않은 거래 '+r.unassigned.length+'건</h3><p class="muted">통장을 등록하기 전에 처리한 거래입니다. 어느 통장에서 오갔는지 골라 주세요.</p>'+table(['날짜','내용','금액','통장'],r.unassigned.map(x=>[bookDay(x.day),docLink(x.doc_id,x.title)+'<small>'+esc([x.fund,x.account,x.party].filter(Boolean).join(' · '))+'</small>',(BigInt(x.amount)<0n?'나감 ':'들어옴 ')+signed(x.amount)+'원',
   form('bank_assign','<input type="hidden" name="docId" value="'+esc(x.doc_id)+'">'+choice('통장','bankId',openBanks().map(y=>[y.id,y.name]),true,openBanks().find(y=>y.fund&&y.fund===x.fund)?.id||''),'정하기')]))+'</section>':'';
 const line=x=>[[bookDay(x.day),bookText(x),BigInt(x.amount)>0n?won(x.amount):'',BigInt(x.amount)<0n?signed(x.amount):'',won(x.balance)]];
 return bankGap(r)+loose+bookSheet('통장별 출납부',ledgerPeriod(r),
  ledgerTable([['통장'],['이월',1],['들어온 돈',1],['나간 돈',1],['잔액',1]],[...r.banks.map(x=>[[esc(x.name)+'<small>'+esc([x.bank,x.number].filter(Boolean).join(' '))+(x.closed?' · 닫은 통장':'')+'</small>',won(x.opening),won(x.income),won(x.expense),won(x.closing)]]),[['합계',...['opening','income','expense','closing'].map(k=>won(String(r.banks.reduce((n,x)=>n+BigInt(x[k]),0n))))],'sum']])+
  r.banks.filter(x=>x.rows.length).map(x=>'<h4>'+esc(x.name)+'</h4>'+ledgerTable([['날짜'],['적요'],['들어온 돈',1],['나간 돈',1],['잔액',1]],[[['','이월','','',won(x.opening)],'sum'],...x.rows.map(line),[['','합계',won(x.income),won(x.expense),won(x.closing)],'sum']])).join(''),
  '통장끼리 옮긴 돈도 들어온 돈과 나간 돈에 들어 있습니다. 실제 통장과 맞는지 확인하세요.');
}
// 별지 제8호서식
const depositRows=r=>r.banks.filter(x=>!x.closed||x.closing!=='0'||x.opening!=='0').map(x=>[x.bank||x.number?'예금':'현금',x.name,x.bank,x.number,x.start_of_year??'0',x.closing,x.fund]);
function depositSheet(r){
 if(!r.banks.length)return bankSheet(r);
 const rows=depositRows(r),sum=i=>won(String(rows.reduce((n,x)=>n+BigInt(x[i]),0n)));
 return bankGap(r)+bookSheet('현금 및 예금명세서',lastDay(r),ledgerTable([['구분'],['예금종류'],['예치은행'],['계좌번호'],['전년도이월액',1],['현재잔액',1],['비고']],[...rows.map(x=>[x.map((y,i)=>i===4||i===5?won(y):esc(y))]),[['계','','','',sum(4),sum(5),''],'sum']]),
  '재무ㆍ회계 규칙 별지 제8호서식입니다. 은행과 계좌번호가 없는 통장은 현금으로 적었습니다. 은행에서 받은 잔액증명서와 맞는지 확인하세요.');
}

// ---- 법정 결산서 (별지 제5호의3·4서식) ----
const statutoryHeads=type=>['관','항','목','구분',type==='income'?'정부보조금':'보조금','시설부담금','후원금','계'];
const cellRows=c=>['예산','결산','증감'].map((k,i)=>[k,...['grant','own','gift','total'].map(x=>c[x][i])]);
function statutoryLines(s){
 return [...s.gwan.flatMap(g=>[...g.hang.flatMap((h,j)=>[...h.mok.map((m,i)=>[[!i&&!j?g.name:'',i?'':h.name,m.name],m.cells]),[['',h.name+' 항 합계',''],h.cells,1]]),[[g.name+' 관 합계','',''],g.cells,1]]),
  ...s.loose.map(x=>[['짝을 정하지 않음','',x.account],x.cells]),[['총계','',''],s.total,1]];
}
const fundNote=r=>{const list=r.funds.filter(x=>!x.class);return !list.length?'':'<p class="notice">아직 확인하지 않은 재원이 있어 이름만 보고 칸을 골랐습니다: '+list.map(x=>esc(x.fund)+' → '+r.classes[x.guess]).join(', ')+'. 아래 "결산서 과목 짝짓기"에서 확인하고 저장하세요.</p>'};
function statutorySheet(r){
 if(!r.chart)return '<p class="notice">먼저 아래 "결산서 과목 짝짓기"에서 우리 기관에 맞는 과목표를 고르고 저장하세요. 이름이 비슷한 과목은 미리 골라 두었습니다.</p>';
 const loose=[...r.income.loose,...r.expense.loose].map(x=>x.account),part=(type,title)=>'<h4>'+title+'</h4><div class="table-scroll" tabindex="0" role="region" aria-label="'+title+' 표"><table class="ds-table book statutory"><thead><tr>'+statutoryHeads(type).map((h,i)=>'<th scope="col"'+(i>3?' class="num"':'')+'>'+h+'</th>').join('')+'</tr></thead>'+
   statutoryLines(r[type]).map(([names,cells,sum])=>'<tbody'+(sum?' class="sum"':'')+'>'+cellRows(cells).map((c,i)=>'<tr>'+(i?'':sum?'<th scope="rowgroup" rowspan="3" colspan="3">'+esc(names.filter(Boolean)[0])+'</th>':names.map(x=>'<td rowspan="3">'+esc(x)+'</td>').join(''))+c.map((x,k)=>k?'<td class="num">'+won(x)+'</td>':'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody>').join('')+'</table></div>';
 return (loose.length?'<p class="notice">짝을 정하지 않은 과목이 있습니다: '+loose.map(esc).join(', ')+'. 총계에는 들어 있지만 관·항에는 빠져 있으니 아래 "결산서 과목 짝짓기"에서 정하세요.</p>':'')+fundNote(r)+
  bookSheet('세입·세출결산서',r.year+'년도 · '+r.charts.find(x=>x.id===r.chart).name,part('income','세입결산')+part('expense','세출결산')+'<div class="ds-figures">'+[['세입 결산액',r.income.total.total[1]],['세출 결산액',r.expense.total.total[1]],['차인잔액',String(BigInt(r.income.total.total[1])-BigInt(r.expense.total.total[1]))]].map(([k,v])=>'<div><small>'+k+'</small><strong>'+won(v)+'</strong></div>').join('')+'</div>',
   '「사회복지법인 및 사회복지시설 재무ㆍ회계 규칙」(2023. 1. 1. 시행) 시설용 서식입니다. 증감은 결산에서 예산을 뺀 돈입니다. 제출하기 전에 관할 지자체가 정한 서식과 맞는지 확인하세요.');
}
// ---- 후원금수입 및 사용결과보고서 (별지 제19호서식) ----
const giftHeads=[['순번','발생일자','후원금 종류','후원자 구분','비영리법인 구분','기타내용','모금자 기관 여부','기부금단체 여부','후원자','내역','금액','비고'],['순번','사용일자','사용내역','금액','결연후원금품 여부','산출기준','비고']];
const giftRows=r=>[r.gifts[0].map((x,i)=>[i+1,x.day,'',x.donor,'','','','',x.party,x.title,x.amount,x.fund]),r.gifts[1].map((x,i)=>[i+1,x.day,x.title,x.amount,'','',x.fund+' · '+x.account])];
function giftSheet(r){
 const [got,used]=giftRows(r),sum=(list,k)=>won(String(list.reduce((n,x)=>n+BigInt(x[k]),0n))),draw=(heads,rows,k)=>ledgerTable(heads.map((h,i)=>[h,i===k?1:0]),[...(rows.length?rows:[heads.map(()=>'')]).map(x=>[x.map((y,i)=>i===k&&y?won(y):esc(y))]),[heads.map((h,i)=>i===0?'계':i===k?sum(rows,k):''),'sum']]);
 const empty=heads=>ledgerTable(heads.map(h=>[h]),[[heads.map(()=>'\u00a0')],[heads.map(()=>'\u00a0')]]),kinds=got.some(x=>!x[3]);
 return fundNote(r)+(kinds?'<p class="notice">후원자 구분이 빈 줄이 있습니다. 아래 "거래처 관리"에 같은 이름으로 후원자를 넣고 구분을 고르면 채워집니다.</p>':'')+
  bookSheet('후원금수입 및 사용결과보고서',r.year+'년 1월 1일 ~ 12월 31일','<h4>1. 후원금 수입명세서</h4>'+draw(giftHeads[0],got,10)+'<h4>2. 후원품 수입명세서</h4>'+empty(['순번','발생일자','후원품 종류','후원자 구분','후원자','내역','품명','수량/단위','상당금액','비고'])+
   '<h4>3. 후원금 사용명세서</h4>'+draw(giftHeads[1],used,3)+'<h4>4. 후원품 사용명세서</h4>'+empty(['순번','사용일자','사용내역','사용처','결연후원금품 여부','수량/단위','상당금액','비고'])+
   '<h4>5. 후원금 전용계좌</h4>'+ledgerTable([['금융기관 등의 명칭'],['계좌번호'],['계좌명의']],(r.giftBanks.length?r.giftBanks:[{bank:'\u00a0',number:'',name:''}]).map(x=>[[esc(x.bank),esc(x.number),x.number?esc(data.organization?.name):'']])),
   '재무ㆍ회계 규칙 별지 제19호서식을 바탕으로 했습니다. 후원금 종류, 결연 여부, 비영리법인 구분, 모금자 기관과 기부금단체 여부, 후원품은 복지온에 기록하지 않으므로 엑셀로 받아 채우세요.');
}
// ---- 과목 전용조서 (별지 제6호서식) ----
function movedRows(r){
 const lines=new Map();for(const x of r.moved){const at=lines.get(x.id)||{...x,sum:0,days:[],why:[]};at.sum+=x.delta;at.days.push(x.day);at.why.push(x.reason.replace(/^전용 \S+ \/ /,''));lines.set(x.id,at)}
 return [...lines.values()].map(x=>[x.project+' · '+x.account+' ('+x.fund+')',[...new Set(x.days)].join(', '),x.current-x.sum,x.sum,x.current,x.spent,x.current-x.spent,[...new Set(x.why)].join(' / ')]);
}
const movedHeads=['과목','전용 연월일','예산액 (1)','전용액 (2)','예산현액 (1+2=3)','지출액 (4)','불용액 (3-4)','전용 사유'];
const movedSheet=r=>bookSheet('과목 전용조서',r.year+'년도',r.moved.length?ledgerTable(movedHeads.map((h,i)=>[h,i>1&&i<7?1:0]),movedRows(r).map(x=>[x.map((y,i)=>i>1&&i<7?won(y):esc(y))])):'<p class="empty">올해 과목끼리 옮긴 예산이 없습니다.</p>','재무ㆍ회계 규칙 별지 제6호서식입니다. 추가경정으로 바뀐 돈은 예산액에 들어 있습니다.');

async function bookExcel(){
 const kind=ledgerKind;if(bookData?.from!==bookKinds[kind].from||main.querySelector('[data-ledger-result]').getAttribute('aria-busy')==='true'){say('불러온 뒤 다시 눌러 주세요.');return}const r=bookData.r,n=v=>{const x=Number(v);return v===''?'':Number.isSafeInteger(x)?x:String(v)};
 if(kind==='statutory'&&!r.chart){say('먼저 과목표를 고르고 저장하세요.');return}
 const sheets={
  bank:()=>[{name:'통장별 잔액',rows:[['통장','은행','계좌번호','재원','이월','들어온 돈','나간 돈','잔액'],...r.banks.map(x=>[x.name,x.bank,x.number,x.fund,n(x.opening),n(x.income),n(x.expense),n(x.closing)])],widths:[18,12,20,12,14,14,14,14]},
   {name:'통장별 출납',rows:[['통장','날짜','적요','재원','과목','거래처·메모','들어온 돈','나간 돈','잔액'],...r.banks.flatMap(x=>[[x.name,'','이월','','','','','',n(x.opening)],...x.rows.map(y=>[x.name,y.day,y.title,y.fund,y.account,y.party,Number(y.amount)>0?n(y.amount):'',Number(y.amount)<0?-n(y.amount):'',n(y.balance)])])],widths:[18,12,30,12,20,18,14,14,14]}],
  deposit:()=>[{name:'현금 및 예금명세서',rows:[['구분','예금종류','예치은행','계좌번호','전년도이월액','현재잔액','비고'],...depositRows(r).map(x=>x.map((y,i)=>i===4||i===5?n(y):y))],widths:[8,18,12,20,14,14,14]}],
  statutory:()=>['income','expense'].map(type=>({name:type==='income'?'세입결산서':'세출결산서',rows:[statutoryHeads(type),...statutoryLines(r[type]).flatMap(([names,cells])=>cellRows(cells).map((c,i)=>[...(i?['','','']:names),c[0],...c.slice(1).map(n)]))],widths:[20,18,22,8,16,16,16,16]})),
  gift:()=>giftRows(r).map((rows,k)=>({name:k?'후원금 사용명세서':'후원금 수입명세서',rows:[giftHeads[k],...rows.map(x=>x.map((y,i)=>i===(k?3:10)?n(y):y))],widths:k?[6,12,30,14,14,16,24]:[6,12,16,14,14,12,14,14,20,30,14,14]})),
  moved:()=>[{name:'과목 전용조서',rows:[movedHeads,...movedRows(r)],widths:[34,14,14,14,16,14,14,36]}],
 }[kind]();
 try{saveFile(bookKinds[kind].name.replace('·','및')+'_'+r.year+(r.month?'-'+String(r.month).padStart(2,'0'):'')+'.xlsx',await XlsxLite.write(sheets),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}catch(e){say(e.message)}
}

// ---- 관리 ----
function treasurySection(){
 const t=data.treasury;if(!t||!orgModuleOn('accounting'))return '';
 return boxDetails('통장 관리',bankManage(t))+boxDetails('거래처 관리',partyManage(t))+boxDetails('결산서 과목 짝짓기','<div data-codes>'+btn('과목 불러오기','codes-load','1')+'</div>')+boxDetails('회계 월 마감',closeManage(t));
}
const bankForm=(x={})=>'<form class="workform" data-action="bank_save"'+(x.id?' data-id="'+esc(x.id)+'" data-version="'+x.version+'"':'')+'><div class="form-grid">'+field('통장 이름','name','maxlength="40" value="'+esc(x.name||'')+'" placeholder="예: 보조금 통장"')+
 optionalField('은행','bank',x.bank,'maxlength="40"')+optionalField('계좌번호','number',x.number,'maxlength="40" inputmode="numeric"')+optionalField('이 통장에 넣는 재원 (선택)','fund',x.fund,'maxlength="80" list="bank-funds" placeholder="예: 보조금"')+'</div>'+
 (x.id?'<label class="check"><input type="checkbox" name="closed"'+(x.closed?' checked':'')+'>더 쓰지 않는 통장</label>':'')+submit(x.id?'고친 내용 저장':'통장 넣기')+'</form>';
function bankManage(t){
 const today=koreaToday(),end=fiscalYear<Number(today.slice(0,4))?fiscalYear+'-12-31':today,pick=t.banks.filter(x=>!x.closed).map(x=>[x.id,bankLabel(x)]);
 const funds=[...new Set(data.modules.budgets?.map(x=>x.fund)||[])];
 return '<p>통장을 넣으면 지급과 수납을 확인할 때 어느 통장인지 함께 고릅니다. 금고에 둔 현금도 은행을 비워 두고 하나 만들면 됩니다. 은행과 연결되지는 않습니다.</p><datalist id="bank-funds">'+funds.map(x=>'<option value="'+esc(x)+'"></option>').join('')+'</datalist>'+
  t.banks.map(x=>'<details class="sub-details"><summary>'+esc(bankLabel(x))+(x.closed?' · 닫은 통장':'')+'</summary>'+bankForm(x)+'</details>').join('')+'<h3>새 통장</h3>'+bankForm()+
  (t.banks.length?'<h3>'+fiscalYear+'년 통장 이월금</h3><p class="muted">'+fiscalYear+'년 1월 1일에 통장마다 있던 돈입니다. 해 중간에 복지온을 시작했으면 시작한 날의 잔액을 넣고 그 뒤 거래만 적으세요. 현금출납부에 나오는 재원별 이월금은 위 장부의 "전년도 이월금 넣기"에 따로 넣습니다.</p><div data-bank-openings>'+btn('이월금 칸 열기','bank-openings','1')+'</div>':'')+
  (pick.length>1&&fiscalYear<=Number(today.slice(0,4))?'<h3>통장끼리 옮긴 돈</h3>'+form('bank_transfer','<div class="form-grid">'+field('옮긴 날','day','type="date" min="'+fiscalYear+'-01-01" max="'+end+'" value="'+end+'"')+choice('보낸 통장','fromId',pick)+choice('받은 통장','toId',pick)+field('금액 (원)','amount','type="number" min="1" max="1000000000000"')+optionalField('메모 (선택)','note','','maxlength="100"')+'</div>','옮긴 돈 적기')+'<div data-bank-moves></div>':'');
}
function bankOpenings(r){
 const box=main.querySelector('[data-bank-openings]');if(!box)return;
 box.innerHTML=r.banks.map(x=>'<form class="workform inline-form" data-action="bank_opening_save" data-bank="'+esc(x.id)+'" data-before="'+(x.start_of_year??'')+'"><label>'+esc(x.name)+'<input name="amount" type="number" step="1" inputmode="numeric" required value="'+(x.start_of_year??'')+'"></label><button>저장</button></form>').join('');
 const moves=r.banks.flatMap(x=>x.rows.filter(y=>y.transfer&&BigInt(y.amount)<0n).map(y=>({...y,from:x.name}))),list=main.querySelector('[data-bank-moves]');
 if(list)list.innerHTML=moves.length?table(['날짜','옮긴 내용','금액',''],moves.map(x=>[bookDay(x.day),esc(x.from+' → '+x.title.replace(/\(으\)로 옮김$/,''))+(x.party?'<small>'+esc(x.party)+'</small>':''),signed(x.amount)+'원',btn('지우기','bank-move-delete',x.transfer)])):'';
}
const partyForm=(x={})=>'<form class="workform" data-action="party_save"'+(x.id?' data-id="'+esc(x.id)+'" data-version="'+x.version+'"':'')+'><div class="form-grid">'+field('이름','name','maxlength="100" value="'+esc(x.name||'')+'"')+optionalField('사업자등록번호 (선택)','bizNo',x.biz_no,'maxlength="14" inputmode="numeric" placeholder="숫자 열 자리"')+optionalField('대표자 (선택)','owner',x.owner,'maxlength="40"')+optionalField('연락처 (선택)','phone',x.phone,'maxlength="30"')+
 optionalField('은행 (선택)','bank',x.bank,'maxlength="40"')+optionalField('계좌번호 (선택)','number',x.number,'maxlength="40" inputmode="numeric"')+optionalField('예금주 (선택)','holder',x.holder,'maxlength="60"')+
 choice('후원자 구분 (후원자일 때만)','donorKind',['개인','영리법인','비영리법인','민간단체','국가기관','공공기관','소관법인'].map(v=>[v,v]),false,x.donor_kind||'')+'</div>'+optionalField('메모 (선택)','note',x.note,'maxlength="300"')+
 (x.id?'<label class="check"><input type="checkbox" name="hidden"'+(x.hidden?' checked':'')+'>더 거래하지 않음 (고르는 목록에서 뺌)</label>':'')+'<div class="actions">'+(x.id?'<button type="button" data-party-new>새 거래처 넣기로 바꾸기</button>':'')+'<button class="primary">'+(x.id?'고친 내용 저장':'거래처 넣기')+'</button></div></form>';
function partyManage(t){
 const number=x=>x.length===10?x.slice(0,3)+'-'+x.slice(3,5)+'-'+x.slice(5):x;
 return '<p>자주 거래하는 곳과 후원자를 넣어 두면 결의서를 쓸 때 이름을 골라 쓰고, 지급할 때 받는 계좌가 보입니다. 관리자와 회계 담당자만 봅니다. 주민등록번호는 적지 마세요.</p><div data-party-form>'+partyForm(t.parties.find(x=>x.id===partyEdit)||{})+'</div>'+
  (t.parties.length?'<label>거래처 찾기<input type="search" data-party-find placeholder="이름이나 번호"></label>'+table(['이름','사업자등록번호','받는 계좌','연락처',''],t.parties.map(x=>['<span data-party-row>'+esc(x.name)+'</span><small>'+esc([x.donor_kind&&'후원자('+x.donor_kind+')',x.hidden&&'거래하지 않음',x.note].filter(Boolean).join(' · '))+'</small>',esc(number(x.biz_no)),esc([x.bank,x.number,x.holder].filter(Boolean).join(' ')),esc([x.owner,x.phone].filter(Boolean).join(' ')),btn('고치기','party-edit',x.id)])):'');
}
function closeManage(t){
 const now=koreaToday().slice(0,7),months=Array.from({length:12},(_,i)=>fiscalYear+'-'+String(i+1).padStart(2,'0')).filter(x=>x<now),at=new Map(t.closures.map(x=>[x.month,x]));
 return '<p>마감한 달에는 지급·수납을 새로 적거나 통장을 바꿀 수 없습니다. 그해에 넣어 둔 이월금도 고칠 수 없습니다. 예산과 결산서 과목 짝은 마감과 관계없이 바꿀 수 있습니다. 잘못 마감했으면 기관 관리자가 까닭을 적고 다시 엽니다.</p>'+
  (!months.length?'<p class="empty">아직 마감할 수 있는 달이 없습니다. 달이 끝난 뒤 마감합니다.</p>':table(['달','상태','처리'],months.map(m=>{const x=at.get(m),closed=x?.status==='closed',attrs=' data-month="'+m+'" data-version="'+(x?.version||0)+'"';
   return [Number(m.slice(5))+'월',closed?'<strong>마감</strong>':'열림'+(x?' <small>다시 연 까닭: '+esc(x.reason)+'</small>':''),closed?'<small>'+esc(name(x.actor_id)+' · '+date(x.changed_at))+'</small>'+(data.role==='admin'?'<form class="inline-form" data-action="account_reopen"'+attrs+'><label>다시 여는 까닭<input name="reason" maxlength="300" required></label><button>다시 열기</button></form>':''):'<form class="inline-form" data-action="account_close"'+attrs+'><button>'+Number(m.slice(5))+'월 마감</button></form>'];})))+(fiscalYear===Number(now.slice(0,4))?'<p class="muted">'+Number(now.slice(5))+'월은 달이 끝난 뒤에 마감할 수 있습니다.</p>':'');
}
// 과목 짝짓기: 이름이 같은 것은 미리 골라 보여 준다.
let codeReport=null;
function codesForm(r,chart){
 const c=r.charts.find(x=>x.id===chart),pick=a=>r.chart===chart&&a.code||a.guess[chart];
 const options=(type,code)=>[...Map.groupBy(c[type],x=>x.hang[0])].map(([k,list])=>'<optgroup label="'+esc(list[0].gwan[1]+(list[0].gwan[1]===list[0].hang[1]?'':' › '+list[0].hang[1]))+'">'+list.map(x=>orgOption(x.code,x.code+' '+x.name,x.code===code)).join('')+'</optgroup>').join('');
 const part=(type,title)=>{const list=r.accounts.map((a,i)=>({...a,i})).filter(a=>a.type===type);return '<h3>'+title+'</h3>'+(list.length?list.map(a=>'<label class="code-row"><span>'+esc(a.account)+(a.code&&r.chart===chart?'':' <small>확인 필요</small>')+'</span><select name="code'+a.i+'"><option value="">정하지 않음</option>'+options(type,pick(a))+'</select></label>').join(''):'<p class="muted">'+r.year+'년에 쓴 과목이 없습니다.</p>')};
 return '<form class="workform" data-action="statutory_save" data-version="'+r.version+'"><label>우리 기관에 맞는 과목표<select name="chart" data-codes-chart>'+r.charts.map(x=>orgOption(x.id,x.name+' — '+x.who,x.id===chart)).join('')+'</select></label><p class="muted">어느 표인지 모르면 관할 지자체 담당자에게 "재무·회계 규칙 별표 몇 번을 쓰나요?"라고 물어보세요. 어린이집과 법인 회계는 들어 있지 않습니다.</p>'+
  '<p>기관에서 쓰는 과목 이름은 바뀌지 않습니다. 결산서를 만들 때 어느 목에 넣을지만 정합니다. "○○"가 든 목은 기관 과목 이름 그대로 나옵니다. 전년도 이월금은 저절로 들어갑니다.</p>'+
  part('income','세입 과목')+part('expense','세출 과목')+'<h3>재원이 들어갈 칸</h3>'+(r.funds.length?r.funds.map((x,i)=>'<label class="code-row"><span>'+esc(x.fund)+(x.class?'':' <small>확인 필요</small>')+'</span><select name="fund'+i+'">'+Object.entries(r.classes).map(([k,v])=>orgOption(k,v,k===(x.class||x.guess))).join('')+'</select></label>').join(''):'<p class="muted">쓴 재원이 없습니다.</p>')+
  '<div class="actions"><button class="primary">짝짓기 저장</button></div></form>';
}
async function reportInto(selector,body,draw){
 const box=main.querySelector(selector);if(!box)return;const forOrg=org,year=fiscalYear;box.innerHTML='<p class="muted">불러오는 중입니다.</p>';
 try{const r=await api({...body,year});if(box.isConnected&&org===forOrg&&year===fiscalYear)draw(r,box)}catch(e){if(box.isConnected)box.innerHTML='<p class="notice">'+esc(e.message)+'</p>'}
}

function treasurySubmit(b,f){
 const d=f.dataset;
 if(b.action==='bank_save'||b.action==='party_save'){
  if(d.id){b.id=d.id;b.version=Number(d.version)}
  b.closed=!!b.closed;b.hidden=!!b.hidden;partyEdit=null;action(b);
 }else if(b.action==='bank_opening_save')action({...b,year:fiscalYear,bankId:d.bank,before:d.before});
 else if(b.action==='bank_assign'||b.action==='bank_transfer')action(b);
 else if(b.action==='account_close'||b.action==='account_reopen'){
  if(b.action==='account_close'&&!confirm(d.month.slice(0,4)+'년 '+Number(d.month.slice(5))+'월 회계를 마감할까요? 마감하면 그 달의 지급·수납을 더 적을 수 없습니다.'))return true;
  action({...b,month:d.month,version:Number(d.version)});
 }else if(b.action==='statutory_save'){
  const r=codeReport;if(r.chart&&r.chart!==b.chart&&!confirm('과목표를 바꾸면 지난 해에 정한 짝도 모두 지워지고, 지난 해 결산서도 새 과목표로 나옵니다. 바꿀까요?'))return true;
  action({action:b.action,version:Number(d.version),chart:b.chart,codes:r.accounts.map((a,i)=>({type:a.type,account:a.account,code:b['code'+i]||''})),funds:r.funds.map((x,i)=>({fund:x.fund,class:b['fund'+i]}))});
 }else return false;
 return true;
}
document.addEventListener('change',e=>{if(e.target.matches?.('[data-codes-chart]'))main.querySelector('[data-codes]').innerHTML=codesForm(codeReport,e.target.value)});
document.addEventListener('input',e=>{
 if(!e.target.matches?.('[data-party-find]'))return;const word=e.target.value.trim().toLowerCase();
 for(const x of main.querySelectorAll('[data-party-row]')){const row=x.closest('tr');row.hidden=!!word&&!row.textContent.toLowerCase().includes(word)}
});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
 if('codesLoad'in d)void reportInto('[data-codes]',{action:'statutory_report'},(r,box)=>{codeReport=r;box.innerHTML=codesForm(r,r.chart||'center')});
 else if('bankOpenings'in d)void reportInto('[data-bank-openings]',{action:'bank_report',month:0},bankOpenings);
 else if(d.bankMoveDelete){if(confirm('이 이체 기록을 지울까요?'))action({action:'bank_transfer_delete',id:d.bankMoveDelete})}
 else if(d.partyEdit||'partyNew'in d){partyEdit=d.partyEdit||null;const box=main.querySelector('[data-party-form]');box.innerHTML=partyForm(data.treasury.parties.find(x=>x.id===partyEdit)||{});box.querySelector('input').focus()}
});
