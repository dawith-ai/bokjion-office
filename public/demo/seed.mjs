import { logo, seal, stamp } from './sample-images.mjs';

// 체험용 가상 기관. 인물·사업·금액은 모두 지어낸 것이다.
export const people = [
  { id: 'demo-lead', name: '오세진', job: '팀장', email: 'lead@example.org', role: 'manager' },
  { id: 'demo-staff', name: '문가온', job: '사회복지사', email: 'staff@example.org', role: 'staff' },
  { id: 'demo-finance', name: '남도현', job: '회계 담당', email: 'finance@example.org', role: 'finance' },
  { id: 'demo-admin', name: '한지윤', job: '관장(기관 관리자)', email: 'admin@example.org', role: 'admin' },
  { id: 'demo-staff2', name: '서하람', job: '사회복지사', email: 'staff2@example.org', role: 'staff' },
];

export async function seed({ db, call, origin }) {
  const [lead, staff, finance, admin, staff2] = people;
  let org = '';
  const post = async (person, body) => {
    const response = await call(person, origin + '/api/office' + (org ? '?org=' + org : ''), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(body.action + ': ' + data.error);
    return data;
  };
  const get = async person => (await call(person, origin + '/api/office?org=' + org)).json();
  const approve = async (person, id) => {
    const { document } = await post(person, { action: 'document_detail', id });
    return post(person, { action: 'approve', id, version: document.version, note: '' });
  };
  org = (await post(admin, { action: 'create_org', name: '햇살종합사회복지관' })).id;
  for (const p of [lead, staff, finance, staff2]) {
    await post(admin, { action: 'invite', email: p.email, role: p.role });
    await post(p, { action: 'join' });
  }
  for (const name of ['복지사업팀', '운영지원팀']) await post(admin, { action: 'admin_department_create', name });
  const { adminSettings } = await get(admin);
  const team = name => adminSettings.departments.find(d => d.name === name).id;
  for (const [p, t] of [[lead, '복지사업팀'], [staff, '복지사업팀'], [staff2, '복지사업팀'], [finance, '운영지원팀']])
    await post(admin, { action: 'admin_member_save', userId: p.id, expectedRole: p.role, role: p.role, departmentId: team(t), expectedDepartmentId: '' });

  await post(admin, { action: 'org_settings_import_apply', presetId: 'center', parts: ['settings', 'templates'], slotMap: {}, version: 0 });
  await post(admin, { action: 'org_logo_save', logo, version: 1 });
  await post(admin, { action: 'org_seal_save', seal, version: 2 });
  await post(admin, { action: 'org_settings_save', section: 'letterhead', version: 3, value: { sender: '햇살종합사회복지관장', zip: '00000',
    address: '햇살시 햇살구 햇살로 1 (가상 주소)', phone: '02-000-0000', fax: '02-000-0001', email: 'office@example.org', homepage: 'www.example.org' } });
  await post(admin, { action: 'org_settings_save', section: 'finalApprovers', version: 4, value: [lead.id] });
  for (const [p, title] of [[admin, '관장'], [lead, '팀장'], [staff, '사회복지사'], [staff2, '사회복지사']])
    await post(admin, { action: 'member_title_save', userId: p.id, title, expectedTitle: '' });

  await post(lead, { action: 'stamp_save', image: stamp });

  const today = new Date(Date.now() + 32400000), year = today.getUTCFullYear(), month = today.getUTCMonth();
  const day = today.toISOString().slice(0, 10);
  const projects = {};
  for (const [code, name, owner] of [['S01', '경로식당', staff], ['S02', '방과후 공부방', staff2], ['S03', '주민조직화', lead]])
    projects[code] = (await post(admin, { action: 'project_create', year, code, name, owner: owner.id })).id;
  const lines = {};
  for (const [code, account, fund, amount] of [['S01', '사업비 / 급식비', '보조금', 48000000], ['S01', '사업비 / 급식비', '후원금', 6000000],
    ['S02', '사업비 / 프로그램비', '보조금', 18000000], ['S02', '사업비 / 강사비', '보조금', 9600000], ['S03', '사업비 / 회의비', '후원금', 2400000]])
    lines[code + account + fund] = (await post(finance, { action: 'budget_create', projectId: projects[code], account, fund, amount })).id;

  const metrics = {};
  for (const [code, owner, name, unit, plan, actual] of [['S01', staff, '급식 제공 인원', '명', 520, 498], ['S02', staff2, '참여 아동', '명', 60, 57], ['S03', lead, '주민모임', '회', 4, 4]]) {
    const { id } = await post(owner, { action: 'metric_create', projectId: projects[code], name, unit, plan: Array(12).fill(plan) });
    metrics[code] = id;
    await post(owner, { action: 'metric_save', id, version: 1, plan: Array(12).fill(plan),
      actual: Array.from({ length: 12 }, (_, i) => i < month ? Math.round(actual * (1 + ((i * 7) % 11 - 5) / 60)) : 0) });
  }

  // 지난 2주 평일 출퇴근
  for (const p of people) for (let back = 14; back > 0; back--) {
    const d = new Date(today - back * 86400000), w = d.getUTCDay(); if (w % 6 === 0) continue;
    const date = d.toISOString().slice(0, 10), late = (back * 7 + p.name.charCodeAt(0)) % 9;
    await db.prepare('INSERT INTO attendance VALUES(?,?,?,?,?)').bind(org, p.id, date,
      new Date(date + 'T08:5' + late + ':00+09:00').toISOString(), new Date(date + 'T18:0' + late + ':00+09:00').toISOString()).run();
  }
  // 입사일로 계산해 부여한다. 팀장은 예전 부여량 그대로 두어 "연차를 더 부여할 직원"이 보이게 한다.
  await post(admin, { action: 'hr_hire_save', rows: [[lead, year - 7 + '-03-04'], [staff, year - 3 + '-01-02'], [finance, year - 5 + '-07-01'], [staff2, year - 2 + '-05-13']]
    .map(([p, hireDate]) => ({ userId: p.id, hireDate })) });
  await post(admin, { action: 'hr_leave_grant', year, rows: [staff, finance, staff2].map(p => ({ userId: p.id, version: 0 })) });
  await post(admin, { action: 'hr_allocate', userId: lead.id, year, minutes: 15 * 480, version: 0, reason: '연초 부여' });

  const spend = (person, line, amount, title, reason, approvers) =>
    post(person, { action: 'expense_submit', lineId: lines[line], amount, expenseDate: day, title, reason, approvers });
  const rice = await spend(staff, 'S01사업비 / 급식비보조금', 1840000, '경로식당 식재료 구입', '쌀 20kg 12포, 부식 2주분. 견적 2곳 비교 후 낮은 곳으로 정했습니다.', [lead.id]);
  await approve(lead, rice.id);
  await spend(staff2, 'S02사업비 / 프로그램비보조금', 326000, '공부방 겨울 교구 구입', '보드게임 4종과 미술 재료. 아동 15명이 함께 씁니다.', [lead.id, admin.id]);
  await spend(staff, 'S01사업비 / 급식비후원금', 450000, '동지 팥죽 나눔 재료비', '어르신 120명분 팥죽 재료와 포장 용기입니다.', [lead.id, admin.id]);

  // 장부에 보일 이월금, 수입, 지급까지 끝난 지출
  await post(finance, { action: 'ledger_opening_save', year, before: [], rows: [{ fund: '보조금', amount: 1250000 }, { fund: '후원금', amount: 830000 }] });
  await post(finance, { action: 'income_budget_save', year, before: [], rows: [{ fund: '보조금', account: '전년도 이월금', amount: 1250000 }, { fund: '보조금', account: '보조금 수입', amount: 74350000 },
    { fund: '후원금', account: '전년도 이월금', amount: 830000 }, { fund: '후원금', account: '후원금 수입', amount: 7570000 }] });
  // 통장 두 개와 거래처, 법정 결산서 과목 짝
  for (const [name, bank, number, fund] of [['보조금 통장', '햇살은행', '000-12-345678', '보조금'], ['후원금 통장', '햇살은행', '000-12-987654', '후원금']]) await post(finance, { action: 'bank_save', name, bank, number, fund });
  const banks = Object.fromEntries((await get(finance)).treasury.banks.map(x => [x.fund, x.id]));
  for (const [fund, amount] of [['보조금', 1250000], ['후원금', 830000]]) await post(finance, { action: 'bank_opening_save', year, bankId: banks[fund], amount, before: '' });
  for (const p of [{ name: '햇살서점', bizNo: '1234567891', owner: '한책방', bank: '햇살은행', number: '000-55-112233', holder: '햇살서점' }, { name: '햇살상인회', donorKind: '민간단체', note: '해마다 12월에 후원' }, { name: '햇살구청', donorKind: '' }]) await post(finance, { action: 'party_save', ...p });
  for (const [code, fund, account, amount, party, title] of [['S01', '보조금', '보조금 수입', 18900000, '햇살구청', '4분기 운영 보조금'], ['S01', '후원금', '후원금 수입', 1500000, '햇살상인회', '경로식당 후원금']]) {
    const income = await post(finance, { action: 'income_resolve', projectId: projects[code], receiptRef: year + '-' + account, party, plannedDate: day, account, fund, amount, title, reason: '입금 내역을 확인했습니다.', approvers: [admin.id] });
    await approve(admin, income.id);
    await post(finance, { action: 'income_receive', resolutionId: income.id, settlementDate: day, bankId: banks[fund] });
  }
  const books = await spend(staff2, 'S02사업비 / 프로그램비보조금', 412000, '공부방 학습 교재 구입', '학년별 교재 15권입니다.', [lead.id]);
  await approve(lead, books.id);
  const { id: expenseId } = (await get(finance)).modules.expenses.find(e => e.doc_id === books.id);
  const paid = await post(finance, { action: 'expense_resolve', expenseId, party: '햇살서점', approvers: [admin.id] });
  await approve(admin, paid.id);
  await post(finance, { action: 'expense_pay', id: expenseId, resolutionId: paid.id, settlementDate: day, bankId: banks['보조금'] });
  await post(finance, { action: 'statutory_save', version: 0, chart: 'center', funds: [{ fund: '보조금', class: 'grant' }, { fund: '후원금', class: 'gift' }], codes: [['income', '보조금 수입', '313'], ['income', '후원금 수입', '412'], ...['사업비 / 급식비', '사업비 / 프로그램비', '사업비 / 강사비', '사업비 / 회의비'].map(x => ['expense', x, '311'])].map(([type, account, code]) => ({ type, account, code })) });

  const write = (person, kind, title, html, approvers, cooperators = []) => post(person, { action: 'create_doc', kind, title, body: 'DWDOC1:' + html, approvers, cooperators });
  await post(staff2, { action: 'line_save', name: '돈이 드는 일', approvers: [finance.id, lead.id, admin.id], cooperators: [finance.id] });
  const facts = values => '<table><tbody>' + Object.entries(values).map(([k, v]) => '<tr><th>' + k + '</th><td>' + v + '</td></tr>').join('') + '</tbody></table>';
  const minutes = await write(staff, '회의록', month + 1 + '월 복지사업팀 회의록',
    facts({ '회의 일시': day + 'T10:00', '장소': '2층 회의실', '참석자': '오세진 팀장, 문가온, 서하람', '안건': '겨울방학 운영과 배식 시간' }) + '<h3>1. 논의 내용</h3><table><tbody><tr><th>안건</th><th>담당</th><th>기한</th></tr><tr><td>경로식당 배식 시간 조정</td><td>문가온</td><td>다음 주 월요일</td></tr><tr><td>공부방 겨울방학 시간표</td><td>서하람</td><td>이번 주 금요일</td></tr></tbody></table><h3>2. 결정 사항</h3><p>배식은 11시 30분에 시작하고, 거동이 불편한 어르신은 먼저 안내한다.</p>', [lead.id]);
  await approve(lead, minutes.id);
  const later = days => new Date(Date.now() + 32400000 + days * 86400000).toISOString().slice(0, 10);
  const letter = await write(staff, '공문', '겨울방학 자원봉사자 모집 협조 요청',
    facts({ '수신': '햇살고등학교장 (봉사활동 담당 선생님)', '공개 구분': '공개' }) + '<p>1. 귀 기관의 무궁한 발전을 기원합니다.</p><p>2. 우리 복지관은 겨울방학 동안 공부방 아동의 학습을 도울 청소년 자원봉사자를 모집합니다. 아래 내용을 학생들에게 안내해 주시기 바랍니다.</p><table><tbody><tr><th>활동 기간</th><td>방학 중 4주, 주 2회</td></tr><tr><th>모집 인원</th><td>10명</td></tr><tr><th>활동 내용</th><td>숙제 돕기, 보드게임 진행</td></tr></tbody></table><p>붙임  자원봉사 신청서 1부.  끝.</p>', [lead.id, admin.id]);
  await approve(lead, letter.id);
  await approve(admin, letter.id);
  await post(staff, { action: 'letter_sent', docId: letter.id, sentOn: day, receiver: '햇살고등학교장', method: '이메일', note: '봉사 담당 선생님과 통화해 받은 것 확인' });
  await post(admin, { action: 'org_settings_save', section: 'letterClerks', version: 5, value: [finance.id] });
  for (const [title, sender, senderNo, method, due, handler, done] of [
    ['동절기 시설 안전점검 결과 제출 요청', '햇살구청 복지정책과', '복지정책과-1204', '전자문서', 4, staff, ''],
    ['사회복지시설 종사자 보수교육 안내', '햇살시사회복지협의회', '햇살사협-88', '이메일', 0, lead, '팀 회의에서 알리고 신청 대상 3명을 정함']]) {
    const got = await post(finance, { action: 'letter_receive', title, sender, senderNo, receivedOn: day, method, dueOn: due ? later(due) : '', handlerId: handler.id, memo: '', approvers: [] });
    if (done) await post(handler, { action: 'letter_done', docId: got.id, done: true, note: done });
  }
  await write(lead, '사업 계획서', '새해 주민모임 "이웃 식탁" 운영 계획',
    facts({ '사업 기간': '3월 ~ 11월 (9개월)', '사업 대상': '혼자 사는 주민 24명', '장소': '1층 공유부엌', '예산': '2,160,000원 (후원금)' }) + '<h3>1. 사업 목적</h3><p>혼자 식사하는 주민이 한 달에 두 번 함께 음식을 만들고 나누며 이웃 관계를 만든다.</p><h3>2. 세부 추진 내용</h3><table><tbody><tr><th>내용</th><th>시기</th><th>횟수</th></tr><tr><td>참여자 모집과 사전 모임</td><td>3월</td><td>2회</td></tr><tr><td>이웃 식탁 운영</td><td>4~10월</td><td>14회</td></tr><tr><td>평가 모임</td><td>11월</td><td>1회</td></tr></tbody></table><h3>3. 기대 효과</h3><p>참여자 80% 이상이 새로 알게 된 이웃이 생겼다고 답한다.</p>', [admin.id]);
  // 연차는 올해 것만 부여했으므로 연말에는 올해 마지막 날로 신청한다.
  const leaveDay = later(7).startsWith(String(year)) ? later(7) : year + '-12-31';
  await post(staff, { action: 'hr_submit', type: 'leave', workDate: leaveDay, start: '09:00', end: '18:00', breakMinutes: 60, reason: '가족 행사. 경로식당은 서하람 사회복지사가 맡습니다.', approvers: [lead.id] });
  await write(staff2, '업무 협조', '공부방 난방기 점검 요청', facts({ '받는 부서': '운영지원팀', '협조 기한': later(3) }) + '<p>2층 공부방 난방기에서 소음이 납니다. 방학 시작 전에 점검을 부탁드립니다.</p>', [finance.id, lead.id], [finance.id]);
  // 결재가 끝나면 사업 실적에 더해지는 업무일지, 그리고 공람으로 받은 문서
  const log = await post(staff, { action: 'create_draft', title: '경로식당 업무일지 (' + (month + 1) + '월\u00a0' + today.getUTCDate() + '일)', kind: '업무일지',
    body: 'DWDOC1:' + facts({ '업무일': day, '근무 시간': '09:00 ~ 18:00', '이용 인원': '38명' }) + '<p>오늘 점심 38명이 이용했습니다. 새로 오신 어르신 2명은 등록 상담을 마쳤습니다.</p>', approvers: [lead.id] });
  await post(staff, { action: 'metric_link_set', docId: log.id, links: [{ metricId: metrics.S01, month: month + 1, value: 38 }] });
  await post(staff, { action: 'submit_draft', id: log.id, version: log.version ?? 1 });
  await post(staff, { action: 'doc_share_add', id: minutes.id, kind: 'view', userIds: [staff2.id, finance.id] });
  const certificate = await post(staff2, { action: 'certificate_submit', kind: '재직증명서', duty: '공부방 운영', purpose: '은행 제출', submitTo: '', showPosition: true, approvers: [lead.id] });
  await approve(lead, certificate.id);
  const workday = count => { let days = 0; while (count) if (![0, 6].includes(new Date(later(++days)).getUTCDay())) count--; return later(days); };
  for (const [title, ahead, startTime, endTime, place] of [['전체 직원회의', 1, '10:00', '11:00', '2층 회의실'], ['경로식당 위생 점검', 2, '14:00', '', '경로식당'], ['겨울방학 공부방 여는 날', 4, '', '', '공부방']])
    await post(lead, { action: 'calendar_save', title, startDate: workday(ahead), startTime, endTime, place });
  await post(admin, { action: 'announce_save', title: '겨울방학 기간 근무와 당번 안내', pinned: true, again: false,
    body: '방학 동안 공부방은 오전 10시에 문을 엽니다.\n\n1. 공부방 당번은 9시 40분까지 출근해 주세요.\n2. 경로식당 배식은 11시 30분에 시작합니다.\n3. 눈이 많이 오면 단체 문자로 따로 알립니다.' });
  await post(admin, { action: 'leave_notice_send', round: 1, rows: [{ userId: staff2.id, minutes: 5 * 480 }] });
  // 급여: 지난달은 확정했고 이번 달은 아직 만들지 않았다. 금액은 모두 지어낸 것이다.
  const lastMonth = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 7), since = lastMonth.slice(0, 4) + '-01';
  await post(finance, { action: 'pay_rates_save', fromMonth: since, version: 0, rates: (await post(finance, { action: 'pay_read', month: lastMonth })).suggested });
  for (const [person, base, duty, tax] of [[admin, 4100000, 300000, 261400], [lead, 3350000, 200000, 128900], [finance, 2980000, 0, 74350], [staff, 2520000, 0, 35600], [staff2, 2460000, 0, 32490]])
    await post(finance, { action: 'pay_profile_save', userId: person.id, fromMonth: since, version: 0, profile: { kind: 'month', base, hours: 209, items: [...(duty ? [{ name: '직책수당', amount: duty, ordinary: true, taxfree: false }] : []), { name: '식대', amount: 200000, ordinary: true, taxfree: true }],
      pension: true, pensionBase: null, health: true, healthBase: null, employment: true, tax, cuts: [{ name: '상조회비', amount: 10000 }] } });
  await post(finance, { action: 'pay_make', month: lastMonth, payDay: lastMonth + '-25', version: 0 });
  await post(finance, { action: 'pay_confirm', month: lastMonth, version: 1 });
  await post(admin, { action: 'delegation_set', toUserId: lead.id, startDate: later(10), endDate: later(12), reason: '관장 연수' });
  return { org, projects, metrics, minutes: minutes.id, post, get, approve, day, month };
}
