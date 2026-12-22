// New-only institution migration. Preview is advisory and never writes. Commit
// revalidates every row and uses one guarded multi-row INSERT + audit transaction.
const migrationTypes = new Set(['projects', 'metrics', 'staff']);
const maxRows = 50;
const integer = (value, min, max) => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value.trim()))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
};

export async function migrationAction(b, { q, all, db, org, m, user, now, uuid, fail, required, result }) {
  if (!['migration_preview', 'migration_commit'].includes(b.action)) return null;
  if (m.role !== 'admin') fail(403, '기관 관리자만 기관 데이터를 이관할 수 있습니다.');
  if (!migrationTypes.has(b.type)) fail(400, '이관 유형을 확인해 주세요.');
  if(b.type==='staff') return staffMigrationAction(b, {q,all,db,org,user,now,uuid,fail,required,result});
  const year = integer(b.year, 2000, 2100);
  if (year === null) fail(400, '회계연도를 확인해 주세요.');
  if (!Array.isArray(b.rows) || b.rows.length < 1 || b.rows.length > maxRows) fail(400, '1~50행씩 가져오세요.');

  const field = (value, max, label) => {
    const val = required(value, max, label);
    if (/[\x00-\x1f\x7f]/.test(val)) fail(400, label + '에 제어 문자를 사용할 수 없습니다.');
    return val;
  };
  const months = (values, label) => {
    if (!Array.isArray(values) || values.length !== 12) fail(400, label + '은(는) 12개월 값을 입력해 주세요.');
    return values.map((value, i) => {
      const n = integer(value, 0, 1000000000);
      if (n === null) fail(400, (i + 1) + '월 ' + label + '을(를) 확인해 주세요. (0~10억 정수)');
      return n;
    });
  };
  const errors = [], rows = [], inserts = [], seen = new Set();
  // One bounded read per key family, rather than dozens of per-row round trips.
  // Existing projects in other years or other institutions are never exposed.
  const projects = await all('SELECT id,code FROM projects WHERE org_id=? AND year=?', org, year);
  const projectByCode = new Map(projects.map(p => [p.code, p.id]));
  const owners = b.type === 'projects'
    ? new Set((await all('SELECT user_id FROM members WHERE org_id=?', org)).map(x => x.user_id)) : null;
  const existingMetrics = b.type === 'metrics'
    ? new Set((await all('SELECT x.project_id,x.name FROM metrics x JOIN projects p ON p.org_id=x.org_id AND p.id=x.project_id WHERE x.org_id=? AND p.year=?', org, year)).map(x => JSON.stringify([x.project_id, x.name]))) : null;
  for (let i = 0; i < b.rows.length; i++) {
    try {
      const input = b.rows[i];
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, '행 형식을 확인해 주세요.');
      const code = field(input.code, 40, '사업 코드');
      if (b.type === 'projects') {
        const name = field(input.name, 100, '사업명');
        const ownerId = field(input.ownerId, 100, '담당자 ID');
        if (!owners.has(ownerId)) fail(400, '기관에 소속된 담당자를 지정해 주세요.');
        if (seen.has(code)) fail(400, '이관 파일에 같은 사업 코드가 있습니다.');
        seen.add(code);
        if (projectByCode.has(code)) fail(409, '같은 연도의 사업 코드가 이미 존재합니다.');
        const row = { code, name, ownerId };
        rows.push(row);
        inserts.push({ id: uuid(), ...row });
      } else {
        const projectId = projectByCode.get(code);
        if (!projectId) fail(400, '선택한 회계연도의 사업 코드를 먼저 등록해 주세요.');
        const name = field(input.name, 100, '성과지표명');
        const unit = field(input.unit, 30, '단위');
        const plan = months(input.plan, '목표');
        const actual = months(input.actual, '실적');
        const key = JSON.stringify([projectId, name]);
        if (seen.has(key)) fail(400, '이관 파일에 같은 사업·성과지표명이 있습니다.');
        seen.add(key);
        if (existingMetrics.has(key)) fail(409, '같은 사업·성과지표명이 이미 존재합니다.');
        rows.push({ code, name, unit, plan, actual });
        inserts.push({ id: uuid(), code, projectId, name, unit, plan: JSON.stringify(plan), actual: JSON.stringify(actual) });
      }
    } catch (e) {
      if (!e.status) throw e;
      errors.push({ row: i + 2, message: e.message, status: e.status });
    }
  }
  if (b.action === 'migration_preview') {
    return result({ ok: !errors.length, count: rows.length, errors: errors.map(({ row, message }) => ({ row, message })), rows });
  }
  if (errors.length) fail(errors.some(e => e.status === 409) ? 409 : 400, errors.map(e => e.row + '행: ' + e.message).join('\n'));

  const payload = JSON.stringify(inserts);
  // Role, member ownership, project linkage and conflicts are checked again at
  // write time. Each EXISTS/NOT EXISTS predicate controls the ENTIRE INSERT,
  // rather than filtering individual rows, so a changed row blocks every row.
  const adminGuard = "EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role='admin')";
  const insert = b.type === 'projects'
    ? q(`INSERT INTO projects(id,org_id,year,code,name,owner_id)
       SELECT json_extract(i.value,'$.id'),?,?,json_extract(i.value,'$.code'),json_extract(i.value,'$.name'),json_extract(i.value,'$.ownerId')
       FROM json_each(?) i
       WHERE ${adminGuard}
       AND NOT EXISTS(SELECT 1 FROM json_each(?) incoming WHERE NOT EXISTS
         (SELECT 1 FROM members WHERE org_id=? AND user_id=json_extract(incoming.value,'$.ownerId')))
       AND NOT EXISTS(SELECT 1 FROM json_each(?) incoming JOIN projects p
         ON p.org_id=? AND p.year=? AND p.code=json_extract(incoming.value,'$.code'))`,
       org, year, payload, org, user.id, payload, org, payload, org, year)
    : q(`INSERT INTO metrics(id,org_id,project_id,name,unit,plan,actual,version)
       SELECT json_extract(i.value,'$.id'),?,json_extract(i.value,'$.projectId'),json_extract(i.value,'$.name'),
       json_extract(i.value,'$.unit'),json_extract(i.value,'$.plan'),json_extract(i.value,'$.actual'),1
       FROM json_each(?) i
       WHERE ${adminGuard}
       AND NOT EXISTS(SELECT 1 FROM json_each(?) incoming WHERE NOT EXISTS
         (SELECT 1 FROM projects p WHERE p.org_id=? AND p.year=? AND p.id=json_extract(incoming.value,'$.projectId') AND p.code=json_extract(incoming.value,'$.code')))
       AND NOT EXISTS(SELECT 1 FROM json_each(?) incoming JOIN metrics x
         ON x.org_id=? AND x.project_id=json_extract(incoming.value,'$.projectId') AND x.name=json_extract(incoming.value,'$.name'))`,
       org, payload, org, user.id, payload, org, year, payload, org);
  const action = b.type === 'projects' ? '사업 일괄 이관' : '성과지표 일괄 이관';
  const audit = q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
      SELECT ?,?,?,NULL,?,?,? WHERE changes()=?`, uuid(), org, user.id, action, year + '년 · ' + inserts.length + '건', now(), inserts.length);
  let written;
  try {
    written = await db.batch([insert, audit]);
  } catch (e) {
    if (/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE/i.test(String(e?.message || e))) fail(409, '다른 이관이 먼저 처리되었습니다. 다시 검증해 주세요.');
    throw e;
  }
  if (written[0].meta.changes !== inserts.length) fail(409, '권한 또는 이관 대상이 변경되었습니다. 다시 검증해 주세요.');
  return result({ ok: true, count: inserts.length });
}

// Staff imports create pending invitations, not login accounts or existing-member
// mutations. A matching authenticated account accepts the invitation later.
// Department names must already exist in this organization.
const staffRoles=new Map([
  ['staff','staff'],['직원','staff'],['일반 직원','staff'],
  ['manager','manager'],['결재 관리자','manager'],['결재자','manager'],
  ['finance','finance'],['회계 담당','finance'],['회계','finance']
]);
async function staffMigrationAction(b,{q,all,db,org,user,now,uuid,fail,required,result}){
  if(!Array.isArray(b.rows)||b.rows.length<1||b.rows.length>maxRows)fail(400,'1~50행씩 가져오세요.');
  const field=(value,max,label)=>{
    const s=required(value,max,label);
    if(/[\x00-\x1f\x7f]/.test(s))fail(400,label+'에 제어 문자를 사용할 수 없습니다.');
    return s;
  };
  const [members,invites,deps]=await Promise.all([
    all('SELECT email FROM members WHERE org_id=?',org),
    all('SELECT email FROM invitations WHERE org_id=?',org),
    all('SELECT id,name FROM departments WHERE org_id=?',org)
  ]);
  const used=new Set(members.map(x=>x.email.toLowerCase())),pending=new Set(invites.map(x=>x.email.toLowerCase()));
  const departments=new Map(deps.map(d=>[d.name,d.id])),seen=new Set(),rows=[],inserts=[],errors=[];
  for(let i=0;i<b.rows.length;i++){
    try{
      const row=b.rows[i];
      if(!row||typeof row!=='object'||Array.isArray(row))fail(400,'행 형식을 확인해 주세요.');
      const email=field(row.email,254,'이메일').toLowerCase();
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'올바른 로그인 이메일을 입력해 주세요.');
      const role=staffRoles.get(field(row.role,40,'역할'));
      if(!role)fail(400,'일반 직원, 결재 관리자, 회계 담당 중 선택하세요. 기관 관리자 권한은 일괄 부여할 수 없습니다.');
      const department=row.department===undefined||row.department===''?'':field(row.department,80,'부서명');
      const departmentId=department?departments.get(department):null;
      if(department&&!departmentId)fail(400,'기관 설정에 등록된 부서명을 입력해 주세요. 부서가 없으면 먼저 생성하세요.');
      if(seen.has(email))fail(400,'이관 파일에 같은 이메일이 있습니다.');
      seen.add(email);
      if(used.has(email))fail(409,'이미 참여 중인 직원입니다.');
      if(pending.has(email))fail(409,'이미 대기 중인 초대입니다.');
      rows.push({email,role,department});inserts.push({email,role,department,departmentId});
    }catch(e){
      if(!e.status)throw e;
      errors.push({row:i+2,message:e.message,status:e.status});
    }
  }
  if(b.action==='migration_preview')return result({ok:!errors.length,count:rows.length,rows,errors:errors.map(({row,message})=>({row,message}))});
  if(errors.length)fail(errors.some(e=>e.status===409)?409:400,errors.map(e=>e.row+'행: '+e.message).join('\n'));
  const payload=JSON.stringify(inserts),id=uuid(),time=now();
  const insert=q(`INSERT INTO invitations(org_id,email,role,created_at)
    SELECT ?,json_extract(i.value,'$.email'),json_extract(i.value,'$.role'),?
    FROM json_each(?) i
    WHERE EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role='admin')
    AND NOT EXISTS(SELECT 1 FROM json_each(?) incoming JOIN members x
      ON x.org_id=? AND lower(x.email)=json_extract(incoming.value,'$.email'))
    AND NOT EXISTS(SELECT 1 FROM json_each(?) incoming JOIN invitations x
      ON x.org_id=? AND lower(x.email)=json_extract(incoming.value,'$.email'))
    AND NOT EXISTS(SELECT 1 FROM json_each(?) incoming
      WHERE json_extract(incoming.value,'$.departmentId') IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM departments d WHERE d.org_id=?
        AND d.id=json_extract(incoming.value,'$.departmentId') AND d.name=json_extract(incoming.value,'$.department')))`,
    org,time,payload,org,user.id,payload,org,payload,org,payload,org);
  const audit=q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
    SELECT ?,?,?,NULL,'직원 일괄 초대',?,? WHERE changes()=?`,
    id,org,user.id,inserts.length+'건 · 기관 참여 대기',time,inserts.length);
  const assign=q(`INSERT INTO invitation_departments(org_id,email,department_id)
    SELECT ?,json_extract(i.value,'$.email'),json_extract(i.value,'$.departmentId')
    FROM json_each(?) i
    WHERE json_extract(i.value,'$.departmentId') IS NOT NULL
    AND EXISTS(SELECT 1 FROM audit WHERE id=? AND org_id=?)`,org,payload,id,org);
  let written;
  try{written=await db.batch([insert,audit,assign])}
  catch(e){if(/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE/i.test(String(e?.message||e)))fail(409,'다른 초대 등록이 먼저 처리되었습니다. 다시 검증해 주세요.');throw e}
  if(written[0].meta.changes!==inserts.length)fail(409,'권한, 직원 또는 부서 정보가 변경되었습니다. 다시 검증해 주세요.');
  return result({ok:true,count:inserts.length});
}
