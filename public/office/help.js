/* 처음 일하는 사람을 위한 도움말. 업무 용어가 아니라 하려는 일에서 시작한다. */
const helpBtn=(label,attrs)=>'<button type="button" class="primary" '+attrs+'>'+label+'</button>';
const helpForm=(tab,form)=>'data-setup-target="'+tab+'" data-setup-form="'+form+'"';
// [id, 하려는 일, 찾는 말, 순서, 버튼, 필요한 메뉴, 역할]
const helpGroups=[
 ['자주 하는 일',[
  ['buy','물건을 사거나 돈을 써야 해요','구입 지출 품의 영수증 결제 비용 강사비',['<strong>쓰기 전에</strong> 지출 품의를 올립니다. 무엇을, 왜, 얼마에 사는지 적고 어느 예산으로 낼지 고릅니다.','결재가 끝나면 삽니다. 영수증과 세금계산서는 꼭 챙깁니다.','결재가 끝난 품의서를 열어 <strong>영수증·증빙 더 붙이기</strong>로 영수증 사진을 붙입니다. 종이 영수증은 회계 담당에게 넘깁니다. 돈을 보내고 장부에 적는 일은 회계 담당이 합니다.'],['지출 품의 쓰기',helpForm('budget','expense_submit')],'budget'],
  ['rest','휴가를 쓰고 싶어요','연차 반차 휴무 쉬는 날 병가 경조사 공가 예비군',['연차인지 병가·경조휴가·공가인지 고릅니다. 연차가 아닌 휴가는 연차에서 빠지지 않습니다.','휴가 신청에서 종일이나 오전·오후 반차를 고르고 날짜를 넣습니다. 몇 시간만 쉬면 시간 정하기를 누릅니다. 여러 날 쉬면 끝나는 날도 넣습니다.','결재할 사람을 고르고 올립니다.','결재가 끝나야 휴가가 정해집니다. 남은 연차는 같은 화면 아래에 나옵니다.','신청 가능한 시간이 없다고 나오면 관리자에게 연차를 넣어 달라고 하세요.'],['휴가 신청하기','data-help-hr="leave"'],'hr'],
  ['unrest','휴가를 취소하고 싶어요','휴가 변경 철회 일정 바뀜',['결재가 아직 시작되지 않았으면 올린 문서를 열어 회수합니다.','결재가 끝났으면 휴가 신청서를 열고 <strong>휴가 취소 신청</strong>을 누릅니다. 여러 날이면 취소할 날만 고릅니다.','결재가 진행 중이면 지금 차례인 결재자에게 반려해 달라고 합니다.','취소도 결재가 끝나야 반영됩니다. 그때 연차가 돌아옵니다.'],['근태 화면 열기','data-tab="hr"'],'hr'],
  ['late','늦게까지 일해야 해요','야근 초과근무 시간외 수당 주말근무',['<strong>일하기 전에</strong> 초과근무를 신청하고 결재가 끝나면 일합니다.','갑자기 일해서 미리 올리지 못했으면 일한 날부터 31일 안에 신청합니다.','일한 뒤 결과보고에 실제 시간을 적습니다. 결과보고까지 결재가 끝나야 시간으로 셉니다.'],['초과근무 신청하기','data-help-hr="overtime"'],'hr'],
  ['payslip','급여명세서를 보고 싶어요','월급 급여 명세서 공제 세금 4대보험',['급여 담당자가 확정하면 홈에 알림이 뜹니다.','급여 화면에서 달을 골라 명세서를 엽니다. 인쇄하거나 PDF로 저장할 수 있습니다.','금액이 이상하면 급여 담당자에게 물어보세요.'],['급여 화면 열기','data-tab="payroll"'],'hr'],
  ['clock','출근이나 퇴근을 제때 못 눌렀어요','출퇴근 지각 정정 기록',['출근을 늦게 눌렀으면 지금 출근하기를 누르고, 퇴근까지 누른 뒤에 고칩니다.','어제 퇴근을 잊었으면 오늘 출근하기를 먼저 누릅니다.','근태·초과근무 화면 아래 출퇴근 누락·정정 신청에 실제 출근 시각, 퇴근 시각, 까닭을 적습니다.','결재가 끝나면 관리자가 기록에 반영합니다.'],['근태 화면 열기','data-tab="hr"'],'hr'],
  ['trip','출장이나 외근을 가요','교육 방문 차량 운행',['문서 쓰기 맨 위의 기관 맞춤 양식에서 출장이나 외근 양식을 고릅니다. 없으면 일반 기안으로 씁니다.','언제, 어디로, 왜 가는지 적고 결재를 받습니다.','다녀와서 결과를 업무일지나 일반 기안으로 남깁니다.'],['문서 쓰기','data-tab="write"']]
 ]],
 ['문서',[
  ['plan','새 일을 시작하려고 해요','기안 계획 프로그램 사업계획서 허락',['작은 일은 일반 기안, 프로그램이나 사업은 사업 계획서를 고릅니다.','본문의 <strong>예시로 채우기</strong>를 누르고 ○○만 우리 일에 맞게 바꿉니다.','미리보기로 확인하고 결재를 요청합니다.'],['문서 쓰기','data-tab="write"']],
  ['meeting','회의를 했어요','회의록 기록 참석자',['회의록을 고르고 일시, 장소, 참석자를 적습니다.','나눈 말을 모두 적지 않아도 됩니다. 정한 것, 맡은 사람, 기한을 꼭 적습니다.'],['회의록 쓰기','data-help-write="회의록"']],
  ['daily','오늘 한 일을 남겨야 해요','업무일지 일일 보고 실적',['업무일지를 고르고 한 일과 이용 인원을 적습니다.','이용자 이름이나 상담 내용은 적지 않습니다.'],['업무일지 쓰기','data-help-write="업무일지"']],
  ['letter','다른 기관에 문서를 보내야 해요','공문 구청 시청 발송 수신 직인',['공문을 고르고 받는 기관과 부서를 수신에 적습니다.','결재가 끝나고 직인이 등록돼 있으면 공문에 직인이 찍힙니다.','인쇄·PDF로 저장해 이메일, 팩스, 우편으로 보냅니다. 복지온이 대신 보내지는 않습니다.','보낸 뒤 그 공문을 열어 <strong>보낸 기록</strong>을 저장하면 공문 대장에 올라갑니다.'],['공문 쓰기','data-help-write="공문"']],
  ['inbox','다른 기관에서 공문이 왔어요','접수 수신 구청 시청 문서대장 수발',['공문 대장의 받은 공문 접수하기에 보낸 곳, 제목, 받은 날을 적고 파일이나 사진을 붙입니다.','답을 하거나 자료를 내야 하면 담당자와 처리 기한을 정합니다. 담당자의 홈에 할 일로 나옵니다.','기관장에게 먼저 보여야 하면 결재자로 고릅니다. 고르지 않으면 접수만 합니다.','처리가 끝나면 그 공문을 열어 처리 완료를 누릅니다.'],['공문 대장 열기','data-tab="letters"']],
  ['ask','다른 부서에 부탁할 게 있어요','협조 요청 업무협조전',['업무 협조를 고르고 받는 부서와 기한을 적습니다.','무엇을 언제까지 해 주면 되는지 한 가지씩 적습니다.'],['업무 협조 쓰기','data-help-write="업무 협조"']],
  ['done','프로그램이 끝났어요','결과보고 정산 만족도',['사업 결과보고를 고릅니다.','계획과 실제를 나란히 적습니다. 인원과 집행액은 숫자로 씁니다.'],['사업 결과보고 쓰기','data-help-write="사업 결과보고"']],
  ['wait','올린 문서가 어디까지 갔는지 궁금해요','진행 결재 차례 회수 취소',['홈의 내가 올린 문서에 지금 누구 차례인지 나옵니다.','아직 아무도 결재하지 않았으면 문서를 열어 회수할 수 있습니다.'],['내 문서 보기','data-doc-scope="mine"']],
  ['notify','결재할 문서가 오면 바로 알고 싶어요','알림 휴대폰 푸시 소식',['홈 아래쪽 알림에서 <strong>이 기기에서 알림 받기</strong>를 누르고, 브라우저가 물으면 허용합니다.','아이폰은 사파리의 공유 단추에서 홈 화면에 추가한 뒤, 새로 생긴 복지온을 열어 켭니다.','여럿이 쓰는 컴퓨터에서는 켜지 마세요. 로그아웃하면 멈춥니다.'],['홈 열기','data-tab="home"']],
  ['back','문서가 반려됐어요','반려 거절 다시 수정',['반려는 고쳐서 다시 올리라는 뜻입니다. 문서를 열면 까닭이 나옵니다.','<strong>고쳐서 다시 올리기</strong>를 누르면 쓴 내용이 새 문서로 옮겨집니다. 고친 뒤 결재를 다시 요청합니다.','휴가와 초과근무도 날짜와 까닭이 신청 화면으로 옮겨집니다. 붙임서류는 다시 붙여야 합니다.'],['내 문서 보기','data-doc-scope="mine"']],
  ['paper','재직증명서가 필요해요','경력증명서 은행 제출',['직원 화면에서 증명서를 신청합니다.','결재가 끝나면 인쇄합니다. 생년월일은 손으로 적습니다.'],['직원 화면 열기','data-tab="members"']]
 ]],
 ['결재하는 사람',[
  ['announce','모든 직원에게 알릴 것이 있어요','공지 안내 전달 읽음 확인',['공지에서 제목과 내용을 적어 올립니다. 꼭 봐야 하는 것은 목록 맨 위에 둡니다.','올린 공지를 열면 아직 읽지 않은 직원이 나옵니다.'],['공지 열기','data-tab="board"'],'',['admin','manager']],
  ['approve','결재해 달라는 문서가 왔어요','승인 반려 의견 전결',['문서를 열어 내용, 금액, 붙임서류를 봅니다.','맞으면 승인합니다. 다음 사람에게 저절로 넘어갑니다.','고칠 점이 있으면 무엇을 고칠지 의견에 적고 반려합니다.'],['결재할 문서 보기','data-doc-scope="pending"'],'',['admin','manager','finance']],
  ['away','자리를 비워 결재를 못 해요','대결 휴가 위임',['결재함 맨 아래에서 대신 결재할 사람과 기간을 정합니다.','그 기간에는 정한 사람이 나 대신 결재하고, 문서에 대결로 남습니다.'],['결재함 열기','data-tab="docs"'],'',['admin','manager','finance']]
 ]],
 ['회계 담당',[
  ['pay','승인된 지출의 돈을 보내야 해요','결의서 지급 송금 이체',['회계 화면에서 승인된 품의를 골라 지출 결의를 올립니다.','결의까지 결재가 끝나면 은행에서 직접 돈을 보냅니다. 복지온은 돈을 보내지 않습니다.','보낸 날짜를 넣고 지급 확인을 누르면 장부에 적힙니다. 이체확인증은 결의서를 열어 붙입니다.'],['회계 화면 열기','data-tab="accounting"'],'accounting',['admin','finance']],
  ['income','후원금이나 보조금이 들어왔어요','수입 결의 입금 수납',['회계 화면의 수입 결의에 누가, 무엇으로, 얼마를 냈는지 적습니다.','결재가 끝나면 통장에 들어온 날짜로 수납 확인을 누릅니다.'],['회계 화면 열기','data-tab="accounting"'],'accounting',['admin','finance']],
  ['book','장부나 결산이 필요해요','현금출납부 총계정원장 결산 감사',['해마다 한 번 전년도 이월금을 넣습니다.','회계 장부에서 달과 재원을 고르고 인쇄하거나 엑셀로 받습니다.','해마다 내는 결산서는 "법정 결산서"를 고릅니다. 처음 한 번은 과목 짝짓기를 저장합니다.'],['회계 화면 열기','data-tab="accounting"'],'accounting',['admin','finance']],
  ['payroll','직원 급여를 계산해야 해요','월급 급여대장 4대보험 수당 명세서',['처음 한 번 4대보험 요율과 직원별 급여 기준을 넣습니다.','달마다 지급일을 넣고 초안을 만듭니다. 수당으로 정한 초과근무가 저절로 들어갑니다.','직원마다 금액을 확인하고 공단 고지서와 다르면 고칩니다.','확정하면 직원이 자기 명세서를 봅니다. 돈은 은행에서 직접 보냅니다.'],['급여 화면 열기','data-tab="payroll"'],'hr',['admin','finance']],
  ['budget','올해 예산을 넣어야 해요','본예산 추경 전용 편성 엑셀',['사업을 먼저 등록하고, 사업마다 과목과 재원별로 예산을 넣습니다.','쓰던 엑셀이 있으면 그대로 올립니다.','중간에 바뀌면 예산 증액·감액에 까닭을 적습니다.'],['예산 화면 열기','data-tab="budget"'],'budget',['admin','finance']]
 ]],
 ['기관 관리자',[
  ['hire','새 직원이 왔어요','초대 입사 계정 가입',['직원 화면에서 이메일과 하는 일을 등록합니다.','만들어진 가입 링크를 메신저나 문자로 보냅니다.'],['직원 화면 열기','data-tab="members"'],'',['admin']],
  ['leave_job','직원이 그만뒀어요','퇴사 퇴직 인수인계',['그 직원이 결재할 문서가 남았는지 먼저 봅니다.','직원 화면에서 퇴직 처리를 누릅니다. 쓴 문서와 근태 기록은 남습니다.'],['직원 화면 열기','data-tab="members"'],'',['admin']],
  ['password','직원이 비밀번호를 잊었대요','로그인 재설정',['직원 화면에서 비밀번호 재설정 링크를 만들어 본인에게 보냅니다.'],['직원 화면 열기','data-tab="members"'],'',['admin']],
  ['safe','자료가 없어질까 걱정돼요','백업 복구 고장',['마지막 자동 백업 날짜를 봅니다.','한 달에 한 번은 백업 파일을 다른 저장 장치에 옮깁니다.'],['백업 화면 열기','data-tab="backup"'],'',['admin']]
 ]]
];
const helpWords=[
 ['기안','일을 하기 전에 계획을 글로 써서 올리는 것. 쓴 사람을 기안자라고 합니다.'],
 ['결재','올라온 문서를 책임자가 읽고 승인하거나 반려하는 것.'],
 ['결재선','문서를 차례로 결재할 사람들. 보통 팀장, 국장, 기관장 순서입니다.'],
 ['상신','결재해 달라고 문서를 올리는 것. 복지온에서는 결재 요청이라고 합니다.'],
 ['반려','고칠 점이 있어 문서를 돌려보내는 것. 고쳐서 다시 올리면 됩니다.'],
 ['회수','내가 올린 문서를 결재가 시작되기 전에 거둬들이는 것.'],
 ['전결','정해진 사람이 기관장까지 가지 않고 결재를 끝내는 것.'],
 ['대결','결재할 사람이 자리를 비웠을 때 다른 사람이 대신 결재하는 것.'],
 ['참조·공람','결재는 하지 않고 내용을 알도록 함께 보는 것.'],
 ['품의','돈을 쓰기 전에 써도 되는지 허락을 구하는 문서.'],
 ['결의','허락받은 돈을 실제로 내보내거나 받겠다고 정하는 회계 문서. 품의 다음에 씁니다.'],
 ['재원','돈이 어디에서 왔는지. 보조금, 후원금, 자부담처럼 나눕니다.'],
 ['과목','돈을 어디에 쓰는지 나눈 이름. 급식비, 강사비, 운영비 같은 것입니다.'],
 ['본예산','한 해를 시작할 때 정한 예산. 중간에 바뀐 뒤의 금액은 현액이라고 합니다.'],
 ['예약','품의를 올려 앞으로 나갈 돈으로 잡아 둔 금액. 반려되면 풀립니다.'],
 ['집행','예산을 실제로 쓴 것.'],
 ['가용','지금 더 쓸 수 있는 금액. 현액에서 예약과 집행을 뺀 값입니다.'],
 ['이월금','지난해에 쓰고 남아 올해로 넘어온 돈.'],
 ['지정후원금','후원한 사람이 쓸 곳을 정해 준 후원금. 다른 곳에 쓰면 안 됩니다.'],
 ['증빙','돈을 썼다는 증거. 영수증, 세금계산서, 카드 전표 같은 것입니다.'],
 ['근태','출근, 퇴근, 휴가, 초과근무를 통틀어 부르는 말.'],
 ['공가','예비군 훈련이나 투표처럼 나라의 일로 쉬는 휴가. 연차에서 빠지지 않습니다.'],
 ['경조휴가','결혼이나 장례 같은 집안일로 쉬는 휴가. 며칠을 주는지는 기관 규정에 있습니다.'],
 ['직인','기관 이름으로 나가는 문서에 찍는 기관의 도장.'],
 ['수신·경유','수신은 문서를 받는 곳, 경유는 받는 곳에 가기 전에 거치는 곳입니다.']
];
let helpOpen='';
const helpKindOn=attrs=>{const kind=/data-help-write="([^"]+)"/.exec(attrs)?.[1];return !kind||visibleKinds('').includes(kind)};
const helpVisible=()=>helpGroups.map(([title,items])=>[title,items.filter(([,,,,[,attrs],module,who])=>helpKindOn(attrs)&&(!module||orgModuleOn(module))&&(!who||who.includes(data.role)))]).filter(([,items])=>items.length);
function renderHelp(box){
 const item=([id,title,words,steps,[label,attrs]])=>'<details class="help-item" id="help-'+id+'" data-help-text="'+esc(title+' '+words+' '+steps.join(' ').replace(/<[^>]+>/g,''))+'"'+(id===helpOpen?' open':'')+'><summary>'+title+'</summary><ol>'+steps.map(s=>'<li>'+s+'</li>').join('')+'</ol><div class="actions">'+helpBtn(label,attrs)+'</div></details>';
 box.innerHTML='<div class="home-top"><div><h1>도움말</h1><p>하려는 일을 고르면 순서와 바로 가는 버튼이 나옵니다.</p></div></div>'+
 '<section class="panel"><label>찾기<input type="search" data-help-find placeholder="예: 영수증, 반차, 회의" autocomplete="off"></label><p class="muted" role="status" data-help-count></p></section>'+
 helpVisible().map(([title,items])=>'<section class="panel" data-help-group><h2>'+title+'</h2>'+items.map(item).join('')+'</section>').join('')+
 '<section class="panel" data-help-group><h2>말뜻</h2><dl class="help-words">'+helpWords.map(([w,m])=>'<div data-help-text="'+esc(w+' '+m)+'"><dt>'+w+'</dt><dd>'+m+'</dd></div>').join('')+'</dl></section>'+
 '<section class="panel"><h2>연습해 보기</h2><p>체험판에서는 마음껏 눌러도 됩니다. 실제 업무공간에는 아무것도 저장되지 않습니다.</p><div class="actions"><a class="button" href="/demo/index.html">체험판 열기</a></div></section>';
 if(helpOpen){const d=document.getElementById('help-'+helpOpen);d?.scrollIntoView?.({block:'start'});d?.querySelector('summary').focus({preventScroll:true});helpOpen=''}
}
function helpFind(value){
 const words=value.trim().toLowerCase().split(/\s+/).filter(Boolean);let n=0;
 for(const e of main.querySelectorAll('[data-help-text]')){const text=e.dataset.helpText.toLowerCase(),hit=words.every(w=>text.includes(w));e.hidden=!hit;if(hit)n++}
 for(const g of main.querySelectorAll('[data-help-group]'))g.hidden=!g.querySelector('[data-help-text]:not([hidden])');
 main.querySelector('[data-help-count]').textContent=!words.length?'':n?n+'개를 찾았습니다.':'찾는 내용이 없습니다. 더 짧은 말로 찾아보세요.';
}
function helpClick(b){const d=b.dataset;
 if(d.help){helpOpen=d.help;show('help');return true}
 if(d.helpHr){const again=d.again&&lookupDoc(d.again);hrType=d.helpHr;show('hr');const f=main.querySelector('form[data-action="hr_submit"]');if(d.again){rewriteOf={id:d.again,type:d.helpHr};hrRefill(f,again)}f?.scrollIntoView({block:'start'});f?.querySelector('input:not([type=hidden]),select')?.focus({preventScroll:true});return true}
 if(d.helpWrite){show('write');const kind=[...main.querySelectorAll('input[name="kind"]')].find(x=>x.value===d.helpWrite);if(kind){kind.checked=true;kind.dispatchEvent(new Event('change',{bubbles:true}));
  // 종류만 고른 빈 문서는 임시저장하지 않는다.
  clearTimeout(saveTimer);savedKey=null;beginComposer()}main.querySelector('#title')?.focus();return true}
 if(d.expenseAgain){expenseAgain(d.expenseAgain);return true}
 if('assistCopy'in d){void assistCopy(b);return true}
 if('assistInsert'in d){assistInsert(b);return true}
 if('kindExample'in d){fillExample();return true}
 return false;
}
// 반려된 근태 신청의 날짜, 시간, 사유를 새 신청 칸에 옮긴다. 사유는 본문에서 서버가 붙인 줄 다음에 있다.
function hrRefill(f,doc){
 const rows=(data.modules.hr||[]).filter(x=>x.doc_id===doc?.id).sort((a,b)=>a.start<b.start?-1:1),x=rows[0];if(!f||!x)return;
 const lines=doc.body.split('\n'),at=lines.findIndex(l=>/^휴게 \d+분/.test(l)),put=(k,v)=>{if(f.elements[k]&&v!=null)f.elements[k].value=v};
 put('leaveType',x.leave_type||'');put('parentId',x.parent_id);put('workDate',x.work_date);if(rows.length>1)put('endDate',rows.at(-1).work_date);
 put('start',x.start.slice(11,16));put('end',x.end.slice(11,16));put('breakMinutes',x.break_minutes);if(f.elements.breakMinutes)f.elements.breakMinutes.dataset.edited='1';
 put('reason',lines.slice(at+1).filter(l=>!/^(신청 \d+분 \/|그 주 예상 근무|쉬는 근무일 \d+일:|근무를 마친 뒤에 올린)/.test(l)).join('\n'));
 if(f.elements.endDate)void leaveSpan(f);say('반려된 신청의 내용을 옮겼습니다. 고친 뒤 결재할 사람을 확인하고 올리세요.');
}
// 반려된 지출 품의의 내용을 새 품의 칸에 옮긴다. 본문의 첫 다섯 줄은 서버가 붙인 항목이다.
function expenseAgain(id){
 const doc=lookupDoc(id),x=data.modules.expenses.find(e=>e.doc_id===id),line=data.modules.budgets.find(b=>b.id===x?.line_id),project=data.modules.projects.find(p=>p.id===line?.project_id);
 if(project){fiscalYear=project.year;projectFilter=''}
 show('budget');const f=main.querySelector('form[data-action="expense_submit"]');if(!f||!project){say('이 품의의 예산을 찾을 수 없습니다. 회계 담당이나 관리자에게 물어보세요.');return}
 rewriteOf={id,type:'expense'};f.closest('details').open=true;
 for(const [k,v] of [['lineId',x.line_id],['expenseDate',x.expense_date],['amount',x.amount],['title',x.title],['reason',doc.body.split('\n').slice(5).join('\n')]])f.elements[k].value=v;
 f.scrollIntoView({block:'start'});f.elements.title.focus({preventScroll:true});say('반려된 품의의 내용을 옮겼습니다. 붙인 파일은 다시 붙여 주세요. 고친 뒤 결재할 사람을 고르고 결재를 요청하세요.');
}
const helpHint=(text,id)=>'<p class="help-hint">'+text+' <button type="button" class="doc-link" data-help="'+id+'">순서 보기</button></p>';

// ---- 문서 종류별 예시. 바꿔야 할 곳은 모두 ○○로 적어 그대로 올리는 실수를 막는다. ----
const helpList=(...x)=>'<ul>'+x.map(v=>'<li>'+v+'</li>').join('')+'</ul>';
const helpTable=(head,...rows)=>'<table><tbody><tr>'+head.map(v=>'<th>'+v+'</th>').join('')+'</tr>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const kindExamples={
 '일반 기안':['○○ 진행 건','<h3>1. 하려는 일</h3><p>○○을 ○월 ○일에 진행하려고 합니다.</p><h3>2. 필요한 까닭</h3><p>○○ 때문에 필요합니다.</p><h3>3. 진행 방법</h3>'+helpList('언제: ○월 ○일 ○시','어디서: ○○','누가: ○○ 담당')+'<p>검토 후 승인해 주시기 바랍니다.</p>'],
 '업무 협조':['○○ 협조 요청','<p>○○ 진행을 위해 아래 내용을 부탁드립니다.</p><h3>부탁드리는 내용</h3>'+helpList('○○ 준비: ○월 ○일까지','○○ 자료 공유: ○월 ○일까지')+'<h3>문의</h3><p>○○ 담당 ○○○</p>'],
 '사업 계획서':['○○ 프로그램 계획','<h3>1. 왜 하나요</h3><p>○○에 어려움을 겪는 분이 많아 ○○을 돕고자 합니다.</p><h3>2. 무엇을 하나요</h3>'+helpTable(['시기','내용','담당'],['○월','참여자 모집','○○○'],['○월 ~ ○월','○○ 활동 ○회','○○○'],['○월','만족도 조사와 정리','○○○'])+'<h3>3. 예산</h3>'+helpTable(['항목','계산','금액'],['강사비','○원 × ○회','○원'],['재료비','○원 × ○명','○원'])+'<h3>4. 기대하는 변화</h3>'+helpList('참여 인원: ○명','만족도: ○점 이상')],
 '사업 결과보고':['○○ 프로그램 결과','<h3>1. 한 일</h3><p>○월부터 ○월까지 ○○을 ○회 진행했습니다.</p><h3>2. 계획과 결과</h3>'+helpTable(['구분','계획','결과'],['횟수','○회','○회'],['참여 인원','○명','○명'],['예산','○원','○원'])+'<h3>3. 잘된 점</h3><p>○○</p><h3>4. 다음에 고칠 점</h3><p>○○</p>'],
 '업무일지':['○월 ○일 업무일지','<h3>오늘 한 일</h3>'+helpList('오전: ○○','오후: ○○')+'<h3>특이사항</h3><p>○○</p><h3>내일 할 일</h3>'+helpList('○○')],
 '회의록':['○○ 회의록','<h3>1. 나눈 이야기</h3>'+helpList('○○에 대해 의견을 나눔')+'<h3>2. 정한 것</h3>'+helpTable(['할 일','맡은 사람','언제까지'],['○○','○○○','○월 ○일'])+'<h3>3. 다음 회의</h3><p>○월 ○일 ○시, ○○</p>'],
 '공문':['○○ 안내','<p>1. 귀 기관의 무궁한 발전을 기원합니다.</p><p>2. 우리 기관에서 진행하는 ○○과 관련하여 아래와 같이 안내드리니 협조하여 주시기 바랍니다.</p>'+helpList('일시: ○월 ○일 ○시','장소: ○○','대상: ○○')+'<p>붙임 ○○ 1부. 끝.</p>']
};
const exampleButton=()=>'<button type="button" data-kind-example>예시로 채우기</button>';
function fillExample(){
 if(saveFlight){say('저장을 마친 뒤 다시 눌러 주세요.');return}
 const f=composerForm();let v;try{v=readComposer(f)}catch(e){say(e.message);return}
 const [title,body]=kindExamples[v.kind]||[],split=splitKindBody(v.kind,v.body);if(!body||v.template)return;
 if(split.body.trim()&&!confirm('지금 쓴 본문을 예시로 바꿀까요?'))return;
 composerState={...v,title:!v.title.trim()||Object.values(kindExamples).some(x=>x[0]===v.title)?title:v.title,body:joinKindBody(v.kind,split.values,'DWDOC1:'+body)};
 render();scheduleComposer();say('예시를 넣었습니다. ○로 적힌 곳을 우리 일에 맞게 바꿔 주세요.');
}
// 예시 글이 그대로 남은 칸이나 '○월 ○일'처럼 덜 바꾼 숫자만 찾는다. '김○○', '○○동'처럼 가린 글자는 묻지 않는다.
const exampleParts=(title,body)=>[title,...body.replace(/^DWDOC1:/,'').split(/<[^>]+>/)].map(x=>x.trim()).filter(x=>x.includes('○')&&x!=='○○○');
function exampleLeft(v){
 if(assistUsed&&/○/.test(v.title+v.body))return true;
 const known=new Set(Object.values(kindExamples).flatMap(x=>exampleParts(...x)));
 return exampleParts(v.title,v.body).some(x=>known.has(x)||/(^|\s)(○시|○{1,3}(월|일|원|명|회|점))(?=[\s.,~에이]|까지|부터|$)/.test(x));
}
// 업무공간 안에서는 머리글의 사용 안내도 도움말로 연다.
document.querySelector?.('[data-help-link]')?.addEventListener?.('click',e=>{if(org&&data?.organization&&!busy){e.preventDefault();show('help')}});
document.addEventListener('input',e=>{if(e.target.matches?.('[data-help-find]'))helpFind(e.target.value)});
