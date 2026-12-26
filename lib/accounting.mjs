import { approvalChainGuard, ownFinalGuard } from './admin-settings.mjs';

const canPost = m => ['admin', 'finance'].includes(m.role);
const allowed = "EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role IN ('admin','finance'))";

export async function accountingData({all, org, m}) {
  if (!canPost(m)) return {accounting: []};
  const accounting = await all(`
    SELECT r.*, d.status, d.title, j.entry_date, j.debit, j.credit, j.actor_id, j.created_at AS posted_at,
      CASE WHEN n.doc_id IS NULL THEN NULL ELSE printf('%04d-%06d',n.year,n.sequence) END AS registration_number
    FROM resolutions r
    JOIN documents d ON d.org_id=r.org_id AND d.id=r.doc_id
    LEFT JOIN journal j ON j.org_id=r.org_id AND j.doc_id=r.doc_id
    LEFT JOIN document_registrations n ON n.org_id=d.org_id AND n.doc_id=d.id
    WHERE r.org_id=? ORDER BY d.created_at DESC, d.id`, org);
  return {accounting};
}

// A full fiscal-period snapshot, independent of the document list limit. Use a
// single read so every group, ledger row and legacy exclusion shares the same
// database snapshot. Amounts are decimal strings: aggregate money need not fit
// JavaScript's safe integer range.
export async function accountingReport(b,{all,one,org,m,now,fail,result}) {
  if (!canPost(m)) fail(403,'관리자와 회계 담당자만 회계 보고서를 조회할 수 있습니다.');
  const year=b.year, month=b.month??0, projectId=b.projectId??'';
  if(!Number.isInteger(year)||year<2000||year>2100||!Number.isInteger(month)||month<0||month>12||
    typeof projectId!=='string'||projectId.length>80) fail(400,'회계연도, 조회 월 또는 사업을 확인해 주세요.');
  if(projectId && !await one('SELECT id FROM projects WHERE org_id=? AND id=? AND year=?',org,projectId,year))
    fail(404,'해당 회계연도의 사업을 찾을 수 없습니다.');
  const start=month?year+'-'+String(month).padStart(2,'0')+'-01':year+'-01-01';
  const end=month?new Date(Date.UTC(year,month,0)).toISOString().slice(0,10):year+'-12-31';
  const records=await all(`
    SELECT 'journal' AS source,j.doc_id,d.title,j.entry_date,CAST(j.amount AS TEXT) AS amount,
      CASE WHEN j.expense_id IS NULL THEN 'income' ELSE 'expense' END AS type,
      p.id AS project_id,p.code AS project_code,p.name AS project_name,r.fund,r.account,r.party,
      j.debit,j.credit,COALESCE(mem.name,'미등록 직원') AS actor,
      CASE WHEN n.doc_id IS NULL THEN NULL ELSE printf('%04d-%06d',n.year,n.sequence) END AS registration_number
    FROM journal j
    JOIN resolutions r ON r.org_id=j.org_id AND r.doc_id=j.doc_id
    JOIN documents d ON d.org_id=j.org_id AND d.id=j.doc_id
    JOIN projects p ON p.org_id=r.org_id AND p.id=r.project_id
    LEFT JOIN members mem ON mem.org_id=j.org_id AND mem.user_id=j.actor_id
    LEFT JOIN document_registrations n ON n.org_id=j.org_id AND n.doc_id=j.doc_id
    WHERE j.org_id=? AND p.year=? AND (?='' OR p.id=?) AND j.entry_date BETWEEN ? AND ?
    UNION ALL
    SELECT 'legacy',e.doc_id,'',date(e.paid_at,'+9 hours'),CAST(e.amount AS TEXT),'expense',
      p.id,p.code,p.name,l.fund,l.account,'','','','',NULL
    FROM expenses e
    JOIN budget_lines l ON l.org_id=e.org_id AND l.id=e.line_id
    JOIN projects p ON p.org_id=l.org_id AND p.id=l.project_id
    WHERE e.org_id=? AND p.year=? AND (?='' OR p.id=?) AND date(e.paid_at,'+9 hours') BETWEEN ? AND ?
    AND NOT EXISTS(SELECT 1 FROM journal j WHERE j.org_id=e.org_id AND j.expense_id=e.id)
    ORDER BY entry_date,source,doc_id`,org,year,projectId,projectId,start,end,org,year,projectId,projectId,start,end);
  const ledger=[], grouped=new Map(), months=new Map(), accounts=new Map();
  const blank=()=>({count:0,income:0n,expense:0n});
  const add=(t,r,n)=>{t.count++; t[r.type]+=n;};
  const summary=t=>({...t,income:String(t.income),expense:String(t.expense),net:String(t.income-t.expense),debit:String(t.income+t.expense),credit:String(t.income+t.expense)});
  const total=blank();let legacyAmount=0n,legacyCount=0;
  for(let k=month||1;k<=(month||12);k++) {
    const label=year+'-'+String(k).padStart(2,'0');
    months.set(label,{month:label,...blank()});
  }
  for(const r of records) {
    const n=BigInt(r.amount);
    if(r.source==='legacy'){legacyCount++;legacyAmount+=n;continue}
    const {source,...row}=r; ledger.push(row);
    add(total,r,n); add(months.get(r.entry_date.slice(0,7)),r,n);
    const key=JSON.stringify([r.project_id,r.fund,r.account]);
    if(!grouped.has(key)) grouped.set(key,{project_id:r.project_id,project_code:r.project_code,project_name:r.project_name,fund:r.fund,account:r.account,...blank()});
    add(grouped.get(key),r,n);
    for(const [account,side] of [[r.debit,'debit'],[r.credit,'credit']]){
      if(!accounts.has(account))accounts.set(account,{account,debit:0n,credit:0n});
      accounts.get(account)[side]+=n;
    }
  }
  const groups=[...grouped.values()].sort((a,b)=>(a.project_code+' '+a.fund+' '+a.account).localeCompare(b.project_code+' '+b.fund+' '+b.account,'ko')).map(summary);
  const accountTotals=[...accounts.values()].sort((a,b)=>a.account.localeCompare(b.account,'ko')).map(t=>({
    account:t.account,debit:String(t.debit),credit:String(t.credit),netDebit:String(t.debit-t.credit)
  }));
  return result({year,month,projectId,start,end,generated_at:now(),total:summary(total),months:[...months.values()].map(summary),groups,accounts:accountTotals,ledger,
    legacy:{count:legacyCount,amount:String(legacyAmount)}});
}

export async function accountingAction(b, ctx) {
  const {q, one, db, org, m, user, now, uuid, fail, required, result, validateApprovers, attach} = ctx;
  if (b.action==='accounting_report') return await accountingReport(b,ctx);
  if (!['expense_resolve','income_resolve','expense_pay','income_receive'].includes(b.action)) return null;
  if (!canPost(m)) fail(403, '관리자와 회계 담당자만 결의·지급·수납을 처리할 수 있습니다.');
  const time = now();
  const today = new Date(Date.parse(time)+9*3600000).toISOString().slice(0,10);
  const day = v => {
    if (typeof v!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
        !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0,10)!==v)
      fail(400, '올바른 날짜를 입력해 주세요.');
    return v;
  };
  const audit = (id, label, detail) => q(`
    INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at)
    SELECT ?,?,?,?,?,?,? WHERE changes()=1`, uuid(), org, user.id, id, label, detail, time);
  const expense = b.action.startsWith('expense_');
  if (b.action.endsWith('_resolve')) {
    const party = required(b.party,100,'거래처');
    const picked = await validateApprovers(b.approvers), chain = JSON.stringify(picked), own = ownFinalGuard(picked,org,user.id);
    const id = uuid(), kind = expense ? '지출 결의' : '수입 결의';
    let source, guard, params, title, note;
    if (expense) {
      source = await one(`
        SELECT e.id AS expense_id, e.amount, e.expense_date AS planned_date, l.account, l.fund,
               p.id AS project_id, p.name, d.title, d.id AS proposal,
               CASE WHEN registry.doc_id IS NULL THEN NULL ELSE printf('%04d-%06d',registry.year,registry.sequence) END AS proposal_number
        FROM expenses e
        JOIN documents d ON d.org_id=e.org_id AND d.id=e.doc_id
        LEFT JOIN document_registrations registry ON registry.doc_id=d.id AND registry.org_id=d.org_id
        JOIN budget_lines l ON l.org_id=e.org_id AND l.id=e.line_id
        JOIN projects p ON p.org_id=e.org_id AND p.id=l.project_id
        WHERE e.org_id=? AND e.id=? AND d.status='approved' AND e.paid_at IS NULL`,
        org,required(b.expenseId,80,'지출 품의'));
      if (!source) fail(409,'승인된 미지급 품의를 선택해 주세요.');
      title = source.title;
      note = source.proposal_number ? '원품의 문서 번호: '+source.proposal_number : '원품의 내부 ID: '+source.proposal;
      guard = `EXISTS(SELECT 1 FROM expenses e JOIN documents d ON d.org_id=e.org_id AND d.id=e.doc_id
        WHERE e.org_id=? AND e.id=? AND e.paid_at IS NULL AND d.status='approved')`;
      params = [org, source.expense_id];
    } else {
      const p = await one('SELECT * FROM projects WHERE org_id=? AND id=?', org, required(b.projectId,80,'사업'));
      if (!p) fail(404,'사업을 찾을 수 없습니다.');
      const planned = day(b.plannedDate);
      if (Number(planned.slice(0,4))!==p.year) fail(400,'수납 예정일과 사업 연도가 다릅니다.');
      if (!['string','number'].includes(typeof b.amount) || !/^\d{1,13}$/.test(String(b.amount)) ||
          Number(b.amount)<1 || Number(b.amount)>1e12) fail(400,'수입 금액을 확인해 주세요.');
      source = {name:p.name, project_id:p.id, planned_date:planned, amount:Number(b.amount),
        receipt_ref:required(b.receiptRef,80,'수입 증빙 번호'), account:required(b.account,100,'수입 과목'),
        fund:required(b.fund,80,'재원')};
      title = required(b.title,150,'제목');
      note = '수입 증빙 번호: '+source.receipt_ref+'\n'+required(b.reason,2000,'수입 내용');
      guard = '1';
      params = [];
    }
    if (source.account==='보통예금') fail(400,'보통예금과 다른 수입·지출 과목을 사용해 주세요.');
    const body = [kind,source.name,source.account,'재원: '+source.fund,'거래처: '+party,
      '예정일: '+source.planned_date,'금액: '+source.amount.toLocaleString('ko-KR')+'원',note].join('\n');
    // Rejected and withdrawn resolutions remain available as history.
    const [created] = await db.batch([
      q(`INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
        SELECT ?,?,?,?,?,?,'pending',?,0,1,?,?
        WHERE ${allowed} AND (${approvalChainGuard}) AND ${guard}
        AND NOT EXISTS(SELECT 1 FROM resolutions r JOIN documents d ON d.org_id=r.org_id AND d.id=r.doc_id
          WHERE r.org_id=? AND (r.expense_id=? OR r.receipt_ref=?) AND d.status IN ('pending','approved'))${own.sql}`,
        id,org,user.id,title,kind,body,chain,time,time,org,user.id,chain,org,...params,
        org,source.expense_id??null,source.receipt_ref??null,...own.args),
      q(`INSERT INTO resolutions(doc_id,org_id,project_id,expense_id,receipt_ref,planned_date,party,account,fund,amount)
        SELECT ?,?,?,?,?,?,?,?,?,? WHERE changes()=1`,id,org,source.project_id,source.expense_id??null,
        source.receipt_ref??null,source.planned_date,party,source.account,source.fund,source.amount),
      audit(id,kind+' 상신',source.expense_id??source.receipt_ref),
      ...attach(id)
    ]);
    if (!created.meta.changes) fail(409,'이미 결의된 건이거나 권한이 변경되었습니다.');
    return result({id},201);
  }

  if (!b.resolutionId) fail(409,'승인된 결의서를 지정해 주세요.');
  const id = required(b.resolutionId,80,'결의서');
  const date = day(b.settlementDate);
  if (date>today) fail(400,'미래의 지급·수납은 확인할 수 없습니다.');
  const expenseId = expense ? required(b.id,80,'품의') : null;
  // 통장을 등록한 기관은 어느 통장인지 함께 적는다.
  const bankId = b.bankId ? required(b.bankId,80,'통장') : '';
  if (bankId ? !await one('SELECT 1 FROM bank_accounts WHERE org_id=? AND id=? AND closed=0',org,bankId) : await one('SELECT 1 FROM bank_accounts WHERE org_id=? AND closed=0',org))
    fail(400,(expense?'돈이 나간':'돈이 들어온')+' 통장을 골라 주세요.');
  const eligible = `FROM resolutions r
    JOIN documents d ON d.org_id=r.org_id AND d.id=r.doc_id
    JOIN projects p ON p.org_id=r.org_id AND p.id=r.project_id
    WHERE r.org_id=? AND r.doc_id=? AND r.expense_id IS ? AND p.year=? AND d.status='approved'
    AND ${allowed} AND NOT EXISTS(SELECT 1 FROM journal j WHERE j.org_id=r.org_id AND j.doc_id=r.doc_id)`;
  const args = [org,id,expenseId,Number(date.slice(0,4)),org,user.id];
  const writes = [];
  if (expense) writes.push(q(`
    UPDATE expenses SET paid_at=?, paid_by=?
    WHERE org_id=? AND id=? AND paid_at IS NULL
    AND EXISTS(SELECT 1 FROM documents d WHERE d.org_id=expenses.org_id AND d.id=expenses.doc_id AND d.status='approved')
    AND EXISTS(SELECT 1 ${eligible} AND r.amount=expenses.amount)`,time,user.id,org,expenseId,...args));
  // Each payment gates its own posting within the same D1 transaction.
  writes.push(q(`
    INSERT INTO journal(doc_id,org_id,expense_id,receipt_ref,entry_date,debit,credit,amount,actor_id,created_at)
    SELECT r.doc_id,r.org_id,r.expense_id,r.receipt_ref,?,
      CASE WHEN r.expense_id IS NULL THEN '보통예금' ELSE r.account END,
      CASE WHEN r.expense_id IS NULL THEN r.account ELSE '보통예금' END,r.amount,?,?
    ${eligible} ${expense?'AND changes()=1':''}`,date,user.id,time,...args),
    audit(id,expense?'지급 확인·분개':'수납 확인·분개',date));
  if (bankId) writes.push(q('INSERT INTO entry_banks SELECT ?,?,? WHERE changes()=1',org,id,bankId));
  const [first] = await db.batch(writes);
  if (!first.meta.changes) fail(409,'결의 승인 여부와 회계연도, 기존 처리 내역을 확인해 주세요.');
  return result({ok:true});
}
