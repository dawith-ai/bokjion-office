// 현금출납부, 총계정원장, 세입세출 결산. 분개 기록과 예산에서 그때그때 만들고 따로 저장하지 않는다.
// 저장하는 것은 두 가지뿐이다: 재원별 전년도 이월금, 세입 예산.
import { registerBackupTable } from './backup.mjs';

registerBackupTable('ledger_openings', { columns: { org_id: 'text', year: 'integer', fund: 'text', amount: 'integer' }, key: ['year', 'fund'] });
registerBackupTable('income_budgets', { columns: { org_id: 'text', year: 'integer', fund: 'text', account: 'text', amount: 'integer' }, key: ['year', 'fund', 'account'] });

export const carryAccount = '전년도 이월금';
const bank = '보통예금';
const canPost = m => ['admin', 'finance'].includes(m.role);
const allowed = "EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role IN ('admin','finance'))";
const ko = (a, b) => a.localeCompare(b, 'ko') || (a < b ? -1 : a > b ? 1 : 0);
const total = list => list.reduce((n, x) => n + x, 0n);

// 한 회계연도의 실제 수입과 지출. 결의 기능이 생기기 전에 집행한 지출도 넣는다. 그 날짜가 회계연도 밖이면 연도 끝(처음)으로 맞춘다.
// 결산과 잔액을 한 시점에서 읽도록 한 문장으로 가져온다. 금액은 문자열이다.
const entrySql = `SELECT j.doc_id,d.title,j.entry_date AS date,CAST(j.amount AS TEXT) AS amount,j.created_at,
    CASE WHEN j.expense_id IS NULL THEN 'income' ELSE 'expense' END AS type,r.fund,r.account,r.party,p.name AS project,0 AS legacy,NULL AS paid_on,
    CASE WHEN n.doc_id IS NULL THEN NULL ELSE printf('%04d-%06d',n.year,n.sequence) END AS registration_number
  FROM journal j JOIN resolutions r ON r.org_id=j.org_id AND r.doc_id=j.doc_id JOIN documents d ON d.org_id=j.org_id AND d.id=j.doc_id
  JOIN projects p ON p.org_id=r.org_id AND p.id=r.project_id
  LEFT JOIN document_registrations n ON n.org_id=j.org_id AND n.doc_id=j.doc_id
  WHERE j.org_id=? AND p.year=?
  UNION ALL
  SELECT e.doc_id,d.title,max(p.year||'-01-01',min(p.year||'-12-31',date(e.paid_at,'+9 hours'))),CAST(e.amount AS TEXT),e.paid_at,
    'expense',l.fund,l.account,'',p.name,1,date(e.paid_at,'+9 hours'),
    CASE WHEN n.doc_id IS NULL THEN NULL ELSE printf('%04d-%06d',n.year,n.sequence) END
  FROM expenses e JOIN documents d ON d.org_id=e.org_id AND d.id=e.doc_id JOIN budget_lines l ON l.org_id=e.org_id AND l.id=e.line_id
  JOIN projects p ON p.org_id=l.org_id AND p.id=l.project_id
  LEFT JOIN document_registrations n ON n.org_id=e.org_id AND n.doc_id=e.doc_id
  WHERE e.org_id=? AND p.year=? AND e.paid_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM journal j WHERE j.org_id=e.org_id AND j.expense_id=e.id)
  ORDER BY 3,5,1`;

// 재원별 합계. entries의 amount는 BigInt.
function byFund(openings, entries) {
  const sums = new Map(openings.map(x => [x.fund, BigInt(x.amount)]));
  for (const e of entries) sums.set(e.fund, (sums.get(e.fund) ?? 0n) + (e.type === 'income' ? e.amount : -e.amount));
  return [...sums].sort((a, b) => ko(a[0], b[0])).map(([fund, amount]) => ({ fund, amount: String(amount) }));
}

// 장부 세 가지를 만든다. DB를 보지 않는다.
export function buildLedgers({ year, month = 0, fund = '', openings, incomeBudgets, budgets, entries }) {
  const mine = x => !fund || x.fund === fund;
  const all = entries.filter(mine).map(e => ({ ...e, amount: BigInt(e.amount) }));
  const label = k => year + '-' + String(k).padStart(2, '0');
  const first = label(month || 1), last = label(month || 12), monthOf = e => e.date.slice(0, 7);
  const carry = total(openings.filter(mine).map(x => BigInt(x.amount)));
  const net = list => total(list.map(e => e.type === 'income' ? e.amount : -e.amount));
  const split = list => ({ income: total(list.filter(e => e.type === 'income').map(e => e.amount)), expense: total(list.filter(e => e.type === 'expense').map(e => e.amount)) });
  const before = all.filter(e => monthOf(e) < first), shown = all.filter(e => monthOf(e) >= first && monthOf(e) <= last);
  const start = carry + net(before);

  let balance = start;
  const rows = shown.map(e => ({ ...e, amount: String(e.amount), balance: String(balance += e.type === 'income' ? e.amount : -e.amount) }));
  const months = [];
  for (let k = month || 1; k <= (month || 12); k++) {
    const own = split(all.filter(e => monthOf(e) === label(k))), until = split(all.filter(e => monthOf(e) <= label(k)));
    months.push({ month: label(k), income: String(own.income), expense: String(own.expense), sumIncome: String(until.income), sumExpense: String(until.expense),
      balance: String(carry + until.income - until.expense) });
  }

  // 총계정원장: 보통예금은 이월금에서 시작하고, 과목은 회계연도 처음부터의 누계에서 시작한다.
  const accounts = [{ account: bank, side: 'debit', opening: start, items: shown.map((e, i) => ({ row: i, debit: e.type === 'income' ? e.amount : 0n, credit: e.type === 'expense' ? e.amount : 0n })) }];
  const names = [...new Set(all.filter(e => monthOf(e) <= last).map(e => JSON.stringify([e.type, e.account])))].map(x => JSON.parse(x))
    .sort((a, b) => a[0] === b[0] ? ko(a[1], b[1]) : a[0] === 'income' ? -1 : 1);
  for (const [type, account] of names) {
    const own = e => e.type === type && e.account === account;
    accounts.push({ account, type, side: type === 'income' ? 'credit' : 'debit', opening: total(before.filter(own).map(e => e.amount)),
      items: shown.flatMap((e, i) => own(e) ? [{ row: i, debit: type === 'expense' ? e.amount : 0n, credit: type === 'income' ? e.amount : 0n }] : []) });
  }
  const ledger = accounts.map(({ account, type = 'bank', side, opening, items }) => {
    let at = opening;
    const list = items.map(x => ({ row: x.row, debit: String(x.debit), credit: String(x.credit), balance: String(at += side === 'debit' ? x.debit - x.credit : x.credit - x.debit) }));
    return { account, type, side, opening: String(opening), debit: String(total(items.map(x => x.debit))), credit: String(total(items.map(x => x.credit))), closing: String(at), items: list };
  });

  // 결산은 회계연도 처음부터 고른 달 끝까지 센다.
  const until = all.filter(e => monthOf(e) <= last);
  const settle = (type, plans, extra = []) => {
    const lines = new Map();
    const line = x => { const key = JSON.stringify([x.fund, x.account]); if (!lines.has(key)) lines.set(key, { fund: x.fund, account: x.account, budget: 0n, actual: 0n }); return lines.get(key); };
    for (const x of plans.filter(mine)) line(x).budget += BigInt(x.amount);
    for (const x of extra.filter(mine)) line(x).actual += BigInt(x.amount);
    for (const e of until) if (e.type === type) line(e).actual += e.amount;
    const list = [...lines.values()].sort((a, b) => ko(a.fund, b.fund) || (b.account === carryAccount) - (a.account === carryAccount) || ko(a.account, b.account));
    const words = x => ({ ...x, budget: String(x.budget), actual: String(x.actual), left: String(type === 'income' ? x.actual - x.budget : x.budget - x.actual) });
    return { rows: list.map(words), total: words({ budget: total(list.map(x => x.budget)), actual: total(list.map(x => x.actual)) }) };
  };
  const income = settle('income', incomeBudgets, openings.map(x => ({ fund: x.fund, account: carryAccount, amount: x.amount }))), expense = settle('expense', budgets);
  return { year, month, fund, start: first + '-01', end: new Date(Date.UTC(year, month || 12, 0)).toISOString().slice(0, 10),
    cash: { opening: String(start), closing: String(balance), rows, months }, ledger,
    settlement: { income, expense, left: String(BigInt(income.total.actual) - BigInt(expense.total.actual)) } };
}

export async function ledgerAction(b, { q, one, all, db, org, m, user, now, uuid, fail, result }) {
  if (!['ledger_report', 'ledger_opening_save', 'income_budget_save'].includes(b.action)) return null;
  if (!canPost(m)) fail(403, '관리자와 회계 담당자만 회계 장부를 볼 수 있습니다.');
  const { year } = b;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) fail(400, '회계연도를 확인해 주세요.');

  if (b.action === 'ledger_report') {
    const month = b.month ?? 0, fund = b.fund ?? '';
    if (!Number.isInteger(month) || month < 0 || month > 12 || typeof fund !== 'string' || fund.length > 80) fail(400, '조회할 달과 재원을 확인해 주세요.');
    // 한 batch는 같은 시점의 자료를 읽는다.
    const [openings, incomeBudgets, budgets, entries, lastOpenings, lastEntries] = (await db.batch([
      q('SELECT fund,CAST(amount AS TEXT) AS amount FROM ledger_openings WHERE org_id=? AND year=? ORDER BY fund', org, year),
      q('SELECT fund,account,CAST(amount AS TEXT) AS amount FROM income_budgets WHERE org_id=? AND year=? ORDER BY fund,account', org, year),
      q(`SELECT l.fund,l.account,CAST(sum(l.current) AS TEXT) AS amount FROM budget_lines l JOIN projects p ON p.org_id=l.org_id AND p.id=l.project_id
        WHERE l.org_id=? AND p.year=? GROUP BY l.fund,l.account`, org, year),
      q(entrySql, org, year, org, year),
      q('SELECT fund,CAST(amount AS TEXT) AS amount FROM ledger_openings WHERE org_id=? AND year=? ORDER BY fund', org, year - 1),
      q(entrySql, org, year - 1, org, year - 1),
    ])).map(x => x.results);
    const funds = [...new Set([...openings, ...incomeBudgets, ...budgets, ...entries].map(x => x.fund))].sort(ko);
    return result({ ...buildLedgers({ year, month, fund, openings, incomeBudgets, budgets, entries }), funds, openings, incomeBudgets,
      lastYear: byFund(lastOpenings, lastEntries.map(e => ({ ...e, amount: BigInt(e.amount) }))), generated_at: now() });
  }

  // 표 전체를 한꺼번에 바꾼다. before는 화면을 열었을 때의 값이다. 그 사이 다른 사람이 바꿨으면 아무것도 저장하지 않는다.
  const opening = b.action === 'ledger_opening_save', table = opening ? 'ledger_openings' : 'income_budgets', keys = opening ? ['fund'] : ['fund', 'account'];
  const read = (rows, label) => {
    if (!Array.isArray(rows) || rows.length > 100) fail(400, label + '을(를) 확인해 주세요.');
    const list = rows.map(x => {
      const names = keys.map((k, i) => { const v = typeof x?.[k] === 'string' ? x[k].trim() : ''; if (!v || v.length > (i ? 100 : 80) || /[\u0000-\u001f]/.test(v)) fail(400, (i ? '과목' : '재원') + ' 이름을 확인해 주세요.'); return v; });
      const amount = String(x.amount ?? '');
      if (!/^-?\d{1,13}$/.test(amount) || Math.abs(Number(amount)) > 1e12 || !opening && Number(amount) < 0) fail(400, '금액은 원 단위 숫자로 넣어 주세요.');
      return [...names, Number(amount)];
    });
    if (new Set(list.map(x => JSON.stringify(x.slice(0, -1)))).size !== list.length) fail(400, opening ? '같은 재원이 두 번 들어 있습니다.' : '같은 재원과 과목이 두 번 들어 있습니다.');
    return list;
  };
  const rows = read(b.rows, '저장할 내용'), before = read(b.before, '기존 내용');
  const cols = [...keys, 'amount'].join(',');
  const print = `(SELECT json_group_array(json_array(${cols})) FROM (SELECT ${cols} FROM ${table} WHERE org_id=? AND year=? ORDER BY ${keys.join(',')}))`;
  const { x: stored } = await one(`SELECT ${print} AS x`, org, year);
  const canon = list => list.map(x => JSON.stringify(x)).sort().join('\n');
  const conflict = () => fail(409, '다른 직원이 먼저 바꿨습니다. 새로고침해 주세요.');
  if (canon(JSON.parse(stored)) !== canon(before)) conflict();
  // 첫 문장이 권한과 기존 값을 다시 확인하고, 나머지는 그 기록이 남았을 때만 움직인다.
  const id = uuid(), saved = 'EXISTS(SELECT 1 FROM audit WHERE org_id=? AND id=?)';
  // 바뀐 줄만 지우고 넣는다. 마감한 해에도 그대로인 줄은 건드리지 않고 빠진 재원을 채울 수 있다.
  const old = JSON.parse(stored), same = (list, x) => list.some(y => JSON.stringify(y) === JSON.stringify(x));
  const [first] = await db.batch([
    q(`INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,NULL,?,?,? WHERE ${allowed} AND ${print}=?`,
      id, org, user.id, opening ? '전년도 이월금 저장' : '세입 예산 저장', JSON.stringify({ year, before: JSON.parse(stored), rows }), now(), org, user.id, org, year, stored),
    ...old.filter(x => !same(rows, x)).map(x => q(`DELETE FROM ${table} WHERE org_id=? AND year=? AND ${keys.map(k => k + '=?').join(' AND ')} AND ${saved}`, org, year, ...x.slice(0, -1), org, id)),
    ...rows.filter(x => !same(old, x)).map(x => q(`INSERT INTO ${table}(org_id,year,${cols}) SELECT ?,?,${x.map(() => '?').join(',')} WHERE ${saved}`, org, year, ...x, org, id)),
  ]);
  if (!first.meta.changes) conflict();
  return result({ ok: true });
}
