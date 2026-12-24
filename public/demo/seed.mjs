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
  for (const p of [lead, staff, finance, staff2])
    await post(admin, { action: 'hr_allocate', userId: p.id, year, minutes: 15 * 480, version: 0, reason: '연초 부여' });

  const spend = (person, line, amount, title, reason, approvers) =>
    post(person, { action: 'expense_submit', lineId: lines[line], amount, expenseDate: day, title, reason, approvers });
  const rice = await spend(staff, 'S01사업비 / 급식비보조금', 1840000, '경로식당 식재료 구입', '쌀 20kg 12포, 부식 2주분. 견적 2곳 비교 후 낮은 곳으로 정했습니다.', [lead.id]);
  await approve(lead, rice.id);
  await spend(staff2, 'S02사업비 / 프로그램비보조금', 326000, '공부방 겨울 교구 구입', '보드게임 4종과 미술 재료. 아동 15명이 함께 씁니다.', [lead.id, admin.id]);
  await spend(staff, 'S01사업비 / 급식비후원금', 450000, '동지 팥죽 나눔 재료비', '어르신 120명분 팥죽 재료와 포장 용기입니다.', [lead.id, admin.id]);

  const write = (person, kind, title, html, approvers) => post(person, { action: 'create_doc', kind, title, body: 'DWDOC1:' + html, approvers });
  const minutes = await write(staff, '회의록', month + 1 + '월 복지사업팀 회의록',
    '<h3>1. 일시 및 장소</h3><p>' + day + ' 10:00, 2층 회의실</p><h3>2. 논의 내용</h3><table><tbody><tr><th>안건</th><th>담당</th><th>기한</th></tr><tr><td>경로식당 배식 시간 조정</td><td>문가온</td><td>다음 주 월요일</td></tr><tr><td>공부방 겨울방학 시간표</td><td>서하람</td><td>이번 주 금요일</td></tr></tbody></table><h3>3. 결정 사항</h3><p>배식은 11시 30분에 시작하고, 거동이 불편한 어르신은 먼저 안내한다.</p>', [lead.id]);
  await approve(lead, minutes.id);
  await write(staff2, '업무 협조', '공부방 난방기 점검 요청', '<p>2층 공부방 난방기에서 소음이 납니다. 방학 시작 전에 점검을 부탁드립니다.</p>', [lead.id]);
  // 결재가 끝나면 사업 실적에 더해지는 업무일지, 그리고 공람으로 받은 문서
  const log = await post(staff, { action: 'create_draft', title: '경로식당 업무일지 (' + day + ')', kind: '업무일지',
    body: 'DWDOC1:<p>오늘 점심 38명이 이용했습니다. 새로 오신 어르신 2명은 등록 상담을 마쳤습니다.</p>', approvers: [lead.id] });
  await post(staff, { action: 'metric_link_set', docId: log.id, links: [{ metricId: metrics.S01, month: month + 1, value: 38 }] });
  await post(staff, { action: 'submit_draft', id: log.id, version: log.version ?? 1 });
  await post(staff, { action: 'doc_share_add', id: minutes.id, kind: 'view', userIds: [staff2.id, finance.id] });
  return { org, projects, metrics, minutes: minutes.id, post, get, approve, day, month };
}
