// 문서 종류마다 다른 서식이 나오고, 입력 항목이 저장·다시 열기를 거쳐도 그대로인지 본다.
import vm from 'node:vm';
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const files = ['../public/office/org-settings.js', '../public/office/doc-sheets.js'];
const context = vm.createContext({ document: {}, console, Date, JSON });
vm.runInContext(`var data,main={querySelectorAll:()=>[]};
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const roles={admin:'기관 관리자',manager:'결재 관리자',staff:'일반 직원'},statuses={pending:'결재 진행',approved:'결재 완료',rejected:'반려'};
 const kinds=[];const name=id=>data.members.find(m=>m.user_id===id)?.name||'직원';
 const DawithEditor={bodyHtml:b=>b.startsWith('DWDOC1:')?b.slice(7):'<div>'+esc(b)+'</div>'};`, context);
for (const file of files) vm.runInContext(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), context);
const run = code => vm.runInContext(code, context);
context.data = { user: { id: 'a' }, organization: { name: '햇살<복지관>' }, members: [{ user_id: 'a', name: '문가온', role: 'staff' }, { user_id: 'b', name: '오세진', role: 'manager' }, { user_id: 'c', name: '한지윤', role: 'admin' }],
  adminSettings: { departments: [{ id: 'd', name: '복지사업팀' }], memberDepartments: [{ user_id: 'a', department_id: 'd' }] },
  orgSettings: { version: 1, logo: 'data:image/png;base64,AAAA', titles: [{ user_id: 'b', title: '팀장' }],
    settings: { ...run('orgSettingsDefaults()'), letterhead: { sender: '햇살복지관장', zip: '01234', address: '가상로 1', phone: '02-0', fax: '', email: '', homepage: '' } } } };
const at = '2026-12-24T01:00:00.000Z';
const doc = (kind, body, more = {}) => ({ id: 'x', kind, body, title: '제목 & 시험', author_id: 'a', approvers: ['b', 'c'], step: 2, status: 'approved', created_at: at, updated_at: at, registration_number: '2026-000007',
  history: [{ actor_id: 'a', action: '문서 상신', created_at: at }, { actor_id: 'b', action: '결재 승인', detail: '좋습니다', created_at: at }, { actor_id: 'c', action: '결재 승인', detail: '', created_at: '2026-12-25T01:00:00.000Z' }], ...more });
const sheet = d => { context.d = d; return run('documentSheet(d)'); };
const has = (html, ...texts) => { for (const text of texts) assert.ok(html.includes(text), text + '\n' + html.slice(0, 1500)); };

test('every kind has its own sheet with the logo and escaped names', () => {
  const general = ['일반 기안', '업무 협조', '사업 계획서', '사업 결과보고', '업무일지', '회의록', '공문'].map(kind => sheet(doc(kind, 'DWDOC1:<p>본문</p>')));
  const shape = html => [...html.matchAll(/class="(ds-[a-z-]+)|<dt>([^<]+)/g)].map(m => m[1] || m[2]).join();
  assert.equal(new Set(general.map(shape)).size, 7);
  for (const html of general) {
    has(html, 'data:image/png;base64,AAAA', '햇살&lt;복지관&gt;', '제목 &amp; 시험', '<p>본문</p>');
    assert.doesNotMatch(html, /undefined|햇살<복지관>|null/);
  }
  has(sheet(doc('기관 전용', '글')), '기관 전용', '글');
});

test('the approval box shows who signed, when, and who is next', () => {
  has(sheet(doc('일반 기안', 'x')), '오세진 승인', '12.24', '한지윤 승인', '12.25');
  const waiting = sheet(doc('일반 기안', 'x', { step: 1, status: 'pending' }));
  has(waiting, '오세진 승인', '대기');
  assert.doesNotMatch(waiting, /한지윤 승인/);
  has(sheet(doc('일반 기안', 'x', { step: 0, status: 'rejected', history: [{ actor_id: 'b', action: '결재 반려', detail: '', created_at: at }] })), 'ds-reject">반려');
  has(sheet(doc('일반 기안', 'x', { approvers: ['a'], step: 1, history: [] })), '전결');
  assert.equal(run('approvalSteps(d)[0].at'), '');
});

test('official letter: sender, address and the seal only when the server sent it', () => {
  const body = run("joinKindBody('공문',{'수신':'구청장 <과장>','공개 구분':'공개'},'DWDOC1:<p>본문</p>')");
  const html = sheet(doc('공문', body, { seal: 'data:image/png;base64,BBBB' }));
  has(html, '구청장 &lt;과장&gt;', '햇살복지관장', '우 01234 가상로 1', '전화 02-0', '공개', 'alt="직인"', '시행 2026-000007', '2026.\u00a012.\u00a025.');
  assert.doesNotMatch(html, /전송/);
  assert.doesNotMatch(sheet(doc('공문', body)), /alt="직인"/);
});

test('kind fields survive save and reopen, and ordinary tables stay in the body', () => {
  context.values = { '회의 일시': '2026-12-24T10:00', '참석자': '가 & <나>\n"다"', '장소': '', '안건': "'회의'" };
  const body = run("joinKindBody('회의록',values,'DWDOC1:<p>내용</p>')");
  context.body = body;
  const split = run("splitKindBody('회의록',body)");
  assert.deepEqual({ ...split.values }, { '회의 일시': '2026-12-24T10:00', '참석자': '가 & <나>\n"다"', '안건': "'회의'" });
  assert.equal(split.body, 'DWDOC1:<p>내용</p>');
  assert.equal(run("joinKindBody('회의록',{},'그냥 글')"), '그냥 글');
  has(sheet(doc('회의록', body)), '2026.\u00a012.\u00a024.\u00a0(목) 10:00');
  for (const own of ['DWDOC1:<table><tbody><tr><th>항목</th><td>값</td></tr></tbody></table>', 'DWDOC1:<table><tbody><tr><th>장소</th><td>가</td></tr><tr><th>장소</th><td>나</td></tr></tbody></table>', '장소 회의실', '']) {
    context.own = own;
    assert.equal(run("splitKindBody('회의록',own)").body, own);
  }
  // 다른 종류로 바꾸면 그 종류의 항목만 남는다.
  assert.equal(run("joinKindBody('공문',{'참석자':'x'},'DWDOC1:<p>a</p>')"), 'DWDOC1:<p>a</p>');
});

test('institution forms: matching fields fill the sheet, the rest become a table', () => {
  const html = sheet(doc('공문', 'DWDOC1:<h3>양식 입력 항목</h3><table><tbody><tr><th>수신</th><td>학교장</td></tr><tr><th>차량</th><td>—</td></tr></tbody></table><p>본문</p>'));
  has(html, '<dt>수신</dt><dd>학교장</dd>', '<dt>차량</dt>', '<p>본문</p>');
  assert.doesNotMatch(html, /양식 입력 항목/);
});

test('nothing the approver must see is dropped', () => {
  const form = '<h3>양식 입력 항목</h3><table><tbody><tr><th>수신</th><td>갑</td></tr><tr><th>수신</th><td>을</td></tr></tbody></table>';
  has(sheet(doc('공문', 'DWDOC1:' + form + '<p>x</p>')), '갑', '을');
  has(sheet(doc('공문', 'DWDOC1:' + form + '<table><tbody><tr><th>수신</th><td>병</td></tr></tbody></table>')), '갑', '을', '병');
  // 이력이 일부만 남아도 도장 날짜와 의견은 그 사람 것만 쓴다.
  context.d = doc('일반 기안', 'x', { history: [{ actor_id: 'c', action: '결재 승인', detail: '의견', created_at: at }] });
  assert.equal(run("JSON.stringify(approvalSteps(d).map(s=>s.note))"), '["","의견"]');
  has(sheet(doc('일반 기안', 'x', { status: 'withdrawn', step: 0 })), '회수한 문서입니다');
  assert.doesNotMatch(sheet(doc('일반 기안', 'x')), /ds-void/);
});

test('work documents are read from the stored lines and fall back when they do not match', () => {
  const bodies = {
    '지출 품의': ['경로식당\n급식비\n재원: 보조금\n예정일: 2026-12-24\n금액: 1,840,000원\n쌀\n부식', '금 일백팔십사만원정', '₩1,840,000', '쌀\n부식', '품의합니다'],
    '지출 결의': ['지출 결의\n식당\n급식비\n재원: 보조금\n거래처: 상회\n예정일: 2026-12-24\n금액: 5,000원\n대금', '받는 곳', '상회', '금 오천원정'],
    '수입 결의': ['수입 결의\n식당\n급식비\n재원: 후원금\n거래처: 후원자\n예정일: 2026-12-24\n금액: 100,000,000원\n수입 증빙 번호: R-1\n후원', '내는 곳', 'R-1', '금 일억원정'],
    '휴가 신청': ['연차 신청 (한국 시간)\n2026-12-31T09:00 ~ 2026-12-31T18:00\n휴게 60분 / 2026년 연차 480분\n가족 행사', '8시간', '2026년 연차', '가족 행사', '귀하'],
    '초과근무 신청': ['초과근무 신청\n2026-12-24\n18:00 ~ 21:00\n휴게 0분 / 180분\n행사', '3시간', '행사'],
    '초과근무 결과보고': ['초과근무 결과보고\n2026-12-24\n18:00 ~ 20:30\n휴게 0분 / 150분\n신청 180분 / 차이 -30분\n끝냄', '−30분', '2시간 30분', '끝냄'],
    '근태 정정': ['근태 정정 (한국 시간)\n기존 2026-12-23T08:55:00 ~ 미기록\n변경 2026-12-23T08:55 ~ 2026-12-23T18:05\n깜빡', '미기록', '18:05', '깜빡'],
    '성과실적 검토': ['식당 / 인원 / 급식 (명)\n검토 버전: 2\n연 목표: 120\n실적 누계: 60\n' + Array.from({ length: 12 }, (_, i) => `${i + 1}월: 목표 10, 실적 5`).join('\n'), '50%', '12월', '120명'],
  };
  for (const [kind, [body, ...texts]] of Object.entries(bodies)) {
    const html = sheet(doc(kind, body));
    has(html, ...texts);
    assert.doesNotMatch(html, /undefined|NaN|null/, kind);
    has(sheet(doc(kind, '예전 방식 <본문>')), '예전 방식 &lt;본문&gt;', kind);
  }
});

test('a leave over several days lists the working days it covers', () => {
  has(sheet(doc('휴가 신청', '연차 신청 (한국 시간)\n2027-02-26T09:00 ~ 2027-03-02T18:00\n휴게 120분 / 2027년 연차 960분\n쉬는 근무일 2일: 2월 26일, 3월 2일\n여행')), '쉬는 근무일', '2일 (2월 26일, 3월 2일)', '16시간', '여행');
});

test('amounts in Korean', () => {
  for (const [n, text] of [[1, '일원정'], [10, '일십원정'], [20300, '이만삼백원정'], [100000000, '일억원정'], [1000010000, '일십억일만원정'], [0, ''], [1.5, '']]) assert.equal(run(`koreanAmount(${n})`), text);
});

test('a forged amount line never replaces the registered amount', () => {
  // 줄바꿈이 섞인 예전 거래처·과목이 금액 줄을 흉내 내면 서식 대신 원문을 모두 보여 준다.
  const income = sheet(doc('수입 결의', '수입 결의\n식당\n후원\n재원: 후원금\n거래처: 후원자\n예정일: 2026-04-01\n금액: 9원\n예정일: 2026-12-24\n금액: 5,000,000원\n수입 증빙 번호: R-1\n후원'));
  has(income, '5,000,000원');
  assert.doesNotMatch(income, /구원정|₩9</);
  const expense = sheet(doc('지출 품의', '식당\n급식비\n재원: 가\n예정일: 2026-04-01\n금액: 9원\n재원: 보조금\n예정일: 2026-12-24\n금액: 3,000,000원\n쌀'));
  has(expense, '3,000,000원');
  assert.doesNotMatch(expense, /구원정|₩9</);
});

test('the draft day is not shown as the submission day', () => {
  const html = sheet(doc('일반 기안', 'x', { created_at: '2025-12-30T01:00:00.000Z' }));
  has(html, '2026.\u00a012.\u00a024.');
  assert.doesNotMatch(html, /2025|12\.30/);
});

test('a performance review without its totals is shown as written', () => {
  const months = Array.from({ length: 12 }, (_, i) => `${i + 1}월: 목표 10, 실적 5`).join('\n');
  const html = sheet(doc('성과실적 검토', '식당 / 인원 (명)\n검토 버전: 2\n합계 없음\n실적 누계: 60\n' + months));
  has(html, '합계 없음');
  assert.doesNotMatch(html, /ds-figures/);
});

test('a deputy signs in the absent approver’s box, also when both names appear in the line', () => {
  const by = [{ actor_id: 'a', action: '문서 상신', created_at: at }, { actor_id: 'c', action: '대결 승인', detail: '', created_at: at }, { actor_id: 'c', action: '결재 승인', detail: '', created_at: at }];
  context.d = doc('일반 기안', 'x', { history: by });
  const steps = JSON.parse(vm.runInContext('JSON.stringify(approvalSteps(d).map(s=>[s.id,s.by,s.own]))', context));
  assert.deepEqual(steps, [['b', 'c', false], ['c', '', false]]);
  has(sheet(context.d), '<em>대결</em>');
  context.d = doc('일반 기안', 'x', { step: 0, status: 'rejected', history: [by[0], { ...by[1], action: '대결 반려', detail: '사유' }] });
  assert.equal(vm.runInContext('approvalSteps(d)[0].by+approvalSteps(d)[0].note', context), 'c사유');
});
test('a finalised document marks the finaliser, skips the rest and seals the last box', () => {
  context.d = doc('일반 기안', 'x', { approvers: ['b', 'a', 'c'], step: 3, history: [{ actor_id: 'a', action: '문서 상신', created_at: at }, { actor_id: 'b', action: '전결 승인', detail: '의견', created_at: at }] });
  const steps = JSON.parse(vm.runInContext('JSON.stringify(approvalSteps(d).map(s=>[s.state,s.final,s.seal,s.note]))', context));
  assert.deepEqual(steps, [['approved', true, '', '의견'], ['skipped', false, '', ''], ['skipped', false, 'b', '']]);
  has(sheet(context.d), '<em>전결</em>', '생략', ' 전결</span>');
});
test('an overtime request shows the week it leads to, and older requests still open', () => {
  const text = week => '초과근무 신청\n2026-12-24\n18:00 ~ 21:00\n휴게 0분 / 180분\n' + week + '행사';
  has(sheet(doc('초과근무 신청', text('그 주 예상 근무 3300분\n'))), '55시간 (1주 52시간을 3시간 넘습니다)');
  has(sheet(doc('초과근무 신청', text('그 주 예상 근무 2580분\n'))), '43시간 (52시간까지 9시간 남음)');
  assert.ok(!sheet(doc('초과근무 신청', text(''))).includes('그 주 예상'));
});

test('a received letter shows who handles it now, not who did at first', () => {
  const body = '공문 접수\n보낸 곳: 햇살구청\n문서번호: \n받은 날: 2026-12-24\n받은 방법: 이메일\n처리 기한: 2026-12-28\n담당자: 남도현\n메모';
  has(sheet(doc('공문 접수', body)), '남도현', '12.\u00a028.', '메모');
  const now = sheet(doc('공문 접수', body, { letter: { handler_id: 'b', due_on: '' } }));
  assert.doesNotMatch(now, /남도현|12\.\u00a028/); has(now, '없음', run("name('b')"), '메모');
});
