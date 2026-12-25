import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLedgers } from '../lib/ledgers.mjs';
import { processOffice } from '../lib/office.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const org = 'org', at = '2026-12-24T00:00:00.000Z';
function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...args) => sqlite.prepare(sql).run(...args), get = (sql, ...args) => sqlite.prepare(sql).get(...args);
  for (const o of [org, 'other']) run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', o, o, at);
  for (const [o, id, role] of [[org, 'boss', 'admin'], [org, 'money', 'finance'], [org, 'lead', 'manager'], [org, 'worker', 'staff'], ['other', 'money', 'finance']])
    run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', o, id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite);
  let beforeBatch; const batch = db.batch; db.batch = list => { const fn = beforeBatch; beforeBatch = null; fn?.(); return batch(list); };
  const call = async (who, b, status = 200, o = org) => {
    const r = await processOffice(new Request('https://t.local/api/office?org=' + o, { method: 'POST', headers: { origin: 'https://t.local', 'content-type': 'application/json' }, body: JSON.stringify(b) }), db, { id: who, email: who + '@example.org', name: who });
    const body = await r.json(); assert.equal(r.status, status, JSON.stringify([b.action, body])); return body;
  };
  // 사업과 예산, 수입·지출 분개를 바로 넣는다.
  let n = 0;
  const project = (id, year, o = org) => { run("INSERT INTO projects VALUES(?,?,?,?,?,'boss')", id, o, year, id, id); };
  const line = (id, p, account, fund, amount, o = org) => run('INSERT INTO budget_lines VALUES(?,?,?,?,?,?,?,1)', id, o, p, account, fund, amount, amount);
  const doc = o => { const id = 'd' + ++n; run("INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at) VALUES(?,?,'money',?,'수입 결의','','approved','[]',1,1,?,?)", id, o, '건 ' + n, at, at); return id; };
  const income = (p, day, fund, account, amount, o = org) => { const id = doc(o); run('INSERT INTO resolutions VALUES(?,?,?,NULL,?,?,?,?,?,?)', id, o, p, 'r' + n, day, '구청', account, fund, amount); run("INSERT INTO journal VALUES(?,?,NULL,?,?,'보통예금',?,?,'money',?)", id, o, 'r' + n, day, account, amount, at); };
  const spend = (p, lineId, day, amount, legacy) => { const id = doc(org), l = get('SELECT * FROM budget_lines WHERE id=?', lineId);
    run('INSERT INTO expenses VALUES(?,?,?,?,?,?,?,?)', 'e' + n, org, lineId, id, amount, day, day + 'T03:00:00.000Z', 'money');
    if (!legacy) { const r = doc(org); run('INSERT INTO resolutions VALUES(?,?,?,?,NULL,?,?,?,?,?)', r, org, p, 'e' + (n - 1), day, '가게', l.account, l.fund, amount); run("INSERT INTO journal VALUES(?,?,?,NULL,?,?,'보통예금',?,'money',?)", r, org, 'e' + (n - 1), day, l.account, amount, at); } };
  return { run, get, call, project, line, income, spend, hook: fn => { beforeBatch = fn; } };
}

test('cash book, general ledger and settlement agree with each other', async t => {
  const o = office(t);
  o.project('P', 2026); o.project('Q', 2025); o.project('X', 2026, 'other');
  o.line('food', 'P', '급식비', '보조금', 1000); o.line('gift', 'P', '행사비', '후원금', 300); o.line('old', 'Q', '급식비', '보조금', 900);
  o.income('Q', '2025-03-02', '보조금', '보조금 수입', 800); o.spend('Q', 'old', '2025-12-31', 650);
  o.income('P', '2026-01-10', '보조금', '보조금 수입', 700); o.income('P', '2026-02-10', '후원금', '후원금 수입', 250); o.income('X', '2026-01-10', '보조금', '보조금 수입', 9999, 'other');
  o.spend('P', 'food', '2026-01-20', 400); o.spend('P', 'gift', '2026-02-20', 100); o.spend('P', 'food', '2026-02-25', 50, true);
  await o.call('money', { action: 'ledger_opening_save', year: 2026, before: [], rows: [{ fund: '보조금', amount: '150' }] });
  await o.call('money', { action: 'income_budget_save', year: 2026, before: [], rows: [{ fund: '보조금', account: '보조금 수입', amount: 720 }, { fund: '보조금', account: '전년도 이월금', amount: 150 }] });

  const year = await o.call('boss', { action: 'ledger_report', year: 2026, month: 0 });
  assert.deepEqual(year.lastYear, [{ fund: '보조금', amount: '150' }]);
  assert.deepEqual(year.cash.rows.map(e => [e.date, e.type, e.amount, e.balance, e.legacy]), [['2026-01-10', 'income', '700', '850', 0], ['2026-01-20', 'expense', '400', '450', 0],
    ['2026-02-10', 'income', '250', '700', 0], ['2026-02-20', 'expense', '100', '600', 0], ['2026-02-25', 'expense', '50', '550', 1]]);
  assert.equal(year.cash.closing, '550');
  assert.equal(year.ledger[0].closing, '550');
  assert.equal(year.settlement.left, '550');
  assert.deepEqual(year.settlement.income.rows, [{ fund: '보조금', account: '전년도 이월금', budget: '150', actual: '150', left: '0' }, { fund: '보조금', account: '보조금 수입', budget: '720', actual: '700', left: '-20' },
    { fund: '후원금', account: '후원금 수입', budget: '0', actual: '250', left: '250' }]);
  assert.deepEqual(year.settlement.expense.rows, [{ fund: '보조금', account: '급식비', budget: '1000', actual: '450', left: '550' }, { fund: '후원금', account: '행사비', budget: '300', actual: '100', left: '200' }]);

  const feb = await o.call('money', { action: 'ledger_report', year: 2026, month: 2 });
  assert.deepEqual([feb.start, feb.end, feb.cash.opening, feb.cash.closing, feb.cash.rows.length], ['2026-02-01', '2026-02-28', '450', '550', 3]);
  assert.deepEqual(feb.cash.months, [{ month: '2026-02', income: '250', expense: '150', sumIncome: '950', sumExpense: '550', balance: '550' }]);
  const food = feb.ledger.find(a => a.account === '급식비');
  assert.deepEqual([food.opening, food.debit, food.closing], ['400', '50', '450']);
  assert.equal(feb.settlement.expense.total.actual, '550');
  const jan = await o.call('money', { action: 'ledger_report', year: 2026, month: 1 });
  assert.equal(jan.settlement.left, '450');

  const gift = await o.call('money', { action: 'ledger_report', year: 2026, month: 0, fund: '후원금' });
  assert.deepEqual([gift.cash.opening, gift.cash.closing, gift.settlement.left, gift.funds.length], ['0', '150', '150', 2]);
});

test('only accounting staff read or change the books, and a stale save changes nothing', async t => {
  const o = office(t), save = (rows, before, who = 'money', status = 200) => o.call(who, { action: 'ledger_opening_save', year: 2026, rows, before }, status);
  for (const who of ['lead', 'worker']) { await o.call(who, { action: 'ledger_report', year: 2026 }, 403); await save([], [], who, 403); }
  for (const rows of [[{ fund: '', amount: 1 }], [{ fund: '가', amount: '1.5' }], [{ fund: '가', amount: 1 }, { fund: ' 가 ', amount: 2 }], [{ fund: '가', amount: '9999999999999' }], 'x']) await save(rows, [], 'money', 400);
  await o.call('money', { action: 'income_budget_save', year: 2026, rows: [{ fund: '가', account: '나', amount: -1 }], before: [] }, 400);
  for (const b of [{ year: 1999 }, { year: 2026, month: 13 }, { year: 2026, fund: 3 }]) await o.call('money', { action: 'ledger_report', ...b }, 400);
  await save([{ fund: '가', amount: -5 }, { fund: '나', amount: 7 }], []);
  await save([{ fund: '가', amount: 1 }], [], 'money', 409);
  // 확인한 뒤 저장하기 직전에 다른 사람이 바꾼 경우
  o.hook(() => o.run("UPDATE ledger_openings SET amount=8 WHERE fund='나'"));
  await save([{ fund: '가', amount: 1 }], [{ fund: '나', amount: '7' }, { fund: '가', amount: '-5' }], 'money', 409);
  assert.deepEqual([o.get("SELECT group_concat(fund||amount) x FROM (SELECT * FROM ledger_openings ORDER BY fund)").x, o.get("SELECT count(*) n FROM audit WHERE action='전년도 이월금 저장'").n], ['가-5,나8', 1]);
  o.hook(() => o.run("UPDATE members SET role='staff' WHERE org_id='org' AND user_id='money'"));
  await save([], [{ fund: '나', amount: 8 }, { fund: '가', amount: -5 }], 'money', 409);
  assert.equal(o.get('SELECT count(*) n FROM ledger_openings').n, 2);
  await o.call('boss', { action: 'org_settings_save', section: 'modules', version: 0, value: { budget: true, accounting: false, performance: true, hr: true } });
  await save([], [{ fund: '나', amount: 8 }, { fund: '가', amount: -5 }], 'boss', 403);
  await o.call('boss', { action: 'ledger_report', year: 2026 });
});

test('sums stay exact beyond the safe integer range', () => {
  const entries = Array.from({ length: 20 }, (_, i) => ({ date: '2026-01-' + String(i + 1).padStart(2, '0'), type: 'income', fund: '가', account: '나', amount: '999999999999999' }));
  const r = buildLedgers({ year: 2026, openings: [{ fund: '가', amount: '1' }], incomeBudgets: [], budgets: [], entries });
  assert.equal(r.cash.closing, '19999999999999981');
  assert.equal(r.settlement.left, r.cash.closing);
});

test('the opening form keeps what it first showed and only suggests real balances', () => {
  const sent = [], c = vm.createContext({ document: { addEventListener() {} }, sent });
  vm.runInContext(`var asked=0,dirty=[],main={querySelector:()=>({querySelectorAll:()=>dirty})};const esc=x=>String(x??'').replaceAll('"','&quot;'),action=b=>sent.push(b),confirm=()=>{asked++;return false},say=()=>{};`, c);
  vm.runInContext(fs.readFileSync('public/office/ledgers.js', 'utf8'), c);
  c.r = { year: 2026, funds: ['가', '나', '다'], openings: [{ fund: '가', amount: '5' }], lastYear: [{ fund: '가', amount: '9' }, { fund: '나', amount: '-7' }, { fund: '다', amount: '3' }], cash: { rows: [] } };
  const note = vm.runInContext('ledgerNote(r)', c);
  assert.match(note, /다 3원/); assert.doesNotMatch(note, /가 9|나 -7/);
  c.form = { dataset: { year: '2026', before: vm.runInContext('ledgerOpeningForm(r)', c).match(/data-before="([^"]*)"/)[1].replaceAll('&quot;', '"') } };
  vm.runInContext("ledgerData={openings:[{fund:'가',amount:'77'}]};ledgerSubmit({action:'ledger_opening_save',fund0:'가',amount0:'6'},form)", c);
  assert.equal(JSON.stringify(sent[0].before), '[{"fund":"가","amount":"5"}]');
  vm.runInContext("dirty=[{value:'1',defaultValue:''}];ledgerSubmit({action:'ledger_opening_save',fund0:'가',amount0:'6'},form)", c);
  assert.deepEqual([sent.length, c.asked], [1, 1]);
});
