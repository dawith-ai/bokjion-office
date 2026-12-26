import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processOffice } from '../lib/office.mjs';
import { validBizNo } from '../lib/treasury.mjs';
import { charts, guessClass, guessCode, buildStatutory } from '../lib/statutory.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const org = 'org', at = '2026-12-24T00:00:00.000Z', now = new Date(Date.now() + 32400000), year = now.getUTCFullYear(), today = now.toISOString().slice(0, 10);
function office(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  const run = (sql, ...args) => sqlite.prepare(sql).run(...args), get = (sql, ...args) => sqlite.prepare(sql).get(...args);
  for (const o of [org, 'other']) run('INSERT INTO organizations(id,name,created_at) VALUES(?,?,?)', o, o, at);
  for (const [o, id, role] of [[org, 'boss', 'admin'], [org, 'money', 'finance'], [org, 'lead', 'manager'], [org, 'worker', 'staff'], ['other', 'alien', 'finance']])
    run('INSERT INTO members(org_id,user_id,email,name,role) VALUES(?,?,?,?,?)', o, id, id + '@example.org', id, role);
  const db = officeAdapter(sqlite);
  const request = async (who, init, o) => { const r = await processOffice(new Request('https://t.local/api/office?org=' + o, init), db, { id: who, email: who + '@example.org', name: who }); return [r.status, await r.json()]; };
  const call = async (who, b, status = 200, o = org) => { const [got, body] = await request(who, { method: 'POST', headers: { origin: 'https://t.local', 'content-type': 'application/json' }, body: JSON.stringify(b) }, o); assert.equal(got, status, JSON.stringify([b.action, body])); return body; };
  const view = async (who, o = org) => (await request(who, {}, o))[1];
  let n = 0;
  const doc = () => { const id = 'd' + ++n; run("INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at) VALUES(?,?,'money',?,'수입 결의','','approved','[]',1,1,?,?)", id, org, '건 ' + n, at, at); return id; };
  const project = (id, y) => run("INSERT INTO projects VALUES(?,?,?,?,?,'boss')", id, org, y, id, id);
  const line = (id, p, account, fund, amount, current = amount) => run('INSERT INTO budget_lines VALUES(?,?,?,?,?,?,?,1)', id, org, p, account, fund, amount, current);
  // 결의만 승인된 상태. 수납은 call로 확인한다.
  const due = (p, day, fund, account, amount) => { const id = doc(); run('INSERT INTO resolutions VALUES(?,?,?,NULL,?,?,?,?,?,?)', id, org, p, 'r' + n, day, '구청', account, fund, amount); return id; };
  const income = (p, day, fund, account, amount) => { const id = due(p, day, fund, account, amount); run("INSERT INTO journal VALUES(?,?,NULL,?,?,'보통예금',?,?,'money',?)", id, org, 'r' + n, day, account, amount, at); return id; };
  const legacy = (lineId, day, amount) => { const id = doc(); run('INSERT INTO expenses VALUES(?,?,?,?,?,?,?,?)', 'e' + n, org, lineId, id, amount, day, day + 'T03:00:00.000Z', 'money'); return id; };
  const bank = async (name, fund = '') => { await call('money', { action: 'bank_save', name, fund }); return get('SELECT id FROM bank_accounts WHERE org_id=? AND name=?', org, name).id; };
  return { run, get, call, view, project, line, due, income, legacy, bank };
}

test('bank books start from the opening balance and agree with the cash book', async t => {
  const o = office(t), y = year - 1; o.project('P', y); o.line('food', 'P', '급식비', '보조금', 1000);
  const first = o.income('P', y + '-01-10', '보조금', '보조금 수입', 700), old = o.legacy('food', y + '-02-20', 250);
  const a = await o.bank('보조금 통장', '보조금'), b = await o.bank('후원금 통장');
  await o.call('money', { action: 'ledger_opening_save', year: y, before: [], rows: [{ fund: '보조금', amount: 100 }] });
  await o.call('money', { action: 'bank_opening_save', year: y, bankId: a, amount: '100', before: '' });
  await o.call('money', { action: 'bank_opening_save', year: y, bankId: a, amount: '120', before: '' }, 409);
  let r = await o.call('money', { action: 'bank_report', year: y });
  assert.deepEqual([r.unassigned.length, r.total, r.book, r.gap], [2, '100', '550', '-450']);
  for (const id of [first, old]) await o.call('money', { action: 'bank_assign', docId: id, bankId: a });
  await o.call('money', { action: 'bank_assign', docId: 'nothing', bankId: a }, 409);
  await o.call('money', { action: 'bank_transfer', day: y + '-03-05', fromId: a, toId: b, amount: 50 });
  await o.call('money', { action: 'bank_transfer', day: y + '-03-05', fromId: a, toId: a, amount: 50 }, 400);
  r = await o.call('money', { action: 'bank_report', year: y });
  assert.deepEqual([r.unassigned.length, r.gap, ...r.banks.map(x => x.closing)], [0, '0', '500', '50']);
  assert.deepEqual(r.banks[0].rows.map(x => [x.day, x.amount, x.balance]), [[y + '-01-10', '700', '800'], [y + '-02-20', '-250', '550'], [y + '-03-05', '-50', '500']]);
  const feb = await o.call('money', { action: 'bank_report', year: y, month: 2 });
  assert.deepEqual([feb.banks[0].opening, feb.banks[0].income, feb.banks[0].expense, feb.banks[0].closing, feb.gap], ['800', '0', '250', '550', '0']);
  await o.call('money', { action: 'bank_transfer_delete', id: r.banks[1].rows[0].transfer });
  assert.equal((await o.call('money', { action: 'bank_report', year: y })).banks[1].closing, '0');
});

test('once a bank account exists, receiving money needs one that is in use', async t => {
  const o = office(t); o.project('P', year); const first = o.due('P', today, '보조금', '보조금 수입', 500), second = o.due('P', today, '보조금', '보조금 수입', 60);
  const receive = (resolutionId, bankId, status = 200) => o.call('money', { action: 'income_receive', resolutionId, settlementDate: today, bankId }, status);
  await receive(first);
  const a = await o.bank('통장');
  await receive(second, undefined, 400); await receive(second, 'nothing', 400);
  await receive(second, a);
  assert.equal(o.get('SELECT bank_id FROM entry_banks WHERE doc_id=?', second).bank_id, a);
  assert.equal(o.get('SELECT count(*) n FROM entry_banks').n, 1);
  const row = (await o.view('money')).treasury.banks[0];
  await o.call('money', { action: 'bank_save', id: a, version: row.version, name: '통장', closed: true });
  await o.call('money', { action: 'bank_save', id: a, version: row.version, name: '늦은 저장' }, 409);
  await o.call('money', { action: 'bank_transfer', day: today, fromId: a, toId: await o.bank('새 통장'), amount: 1 }, 409);
});

test('a closed month refuses every change until an administrator reopens it', async t => {
  const o = office(t), y = year - 1, month = y + '-03'; o.project('P', y);
  const done = o.income('P', month + '-02', '보조금', '보조금 수입', 700), late = o.due('P', month + '-20', '보조금', '보조금 수입', 10), a = await o.bank('가'), b = await o.bank('나');
  const close = (status, version = 0, who = 'money') => o.call(who, { action: 'account_close', month, version }, status);
  await close(409); // 통장을 정하지 않은 거래가 있다
  await o.call('money', { action: 'bank_assign', docId: done, bankId: a });
  await o.call('money', { action: 'account_close', month: today.slice(0, 7), version: 0 }, 400);
  await close(403, 0, 'lead'); await close(200); await close(409);
  const shut = [{ action: 'income_receive', resolutionId: late, settlementDate: month + '-20', bankId: a }, { action: 'bank_assign', docId: done, bankId: b }, { action: 'bank_transfer', day: month + '-09', fromId: a, toId: b, amount: 5 },
    { action: 'bank_opening_save', year: y, bankId: a, amount: 5, before: '4' }, { action: 'ledger_opening_save', year: y, before: [{ fund: '보조금', amount: 4 }], rows: [{ fund: '보조금', amount: 5 }] }];
  // 처음 넣는 이월금은 마감한 뒤에도 넣을 수 있다.
  await o.call('money', { ...shut[3], amount: 4, before: '' }); await o.call('money', { ...shut[4], before: [], rows: [{ fund: '보조금', amount: 4 }] });
  await o.call('money', { action: 'ledger_opening_save', year: y, before: [{ fund: '보조금', amount: 4 }], rows: [{ fund: '보조금', amount: 4 }, { fund: '후원금', amount: 9 }] });
  shut[4].before.push({ fund: '후원금', amount: 9 }); shut[4].rows.push({ fund: '후원금', amount: 9 });
  for (const x of shut) assert.match((await o.call('money', x, 409)).error, /마감한 회계 월/);
  assert.deepEqual([o.get('SELECT count(*) n FROM bank_transfers').n, o.get("SELECT amount FROM ledger_openings WHERE fund='보조금'").amount, o.get('SELECT amount FROM bank_openings').amount], [0, 4, 4]);
  await o.call('money', { ...shut[2], day: y + '-04-01' });
  await o.call('money', { action: 'account_reopen', month, version: 1, reason: '빠진 수입' }, 403);
  await o.call('boss', { action: 'account_reopen', month, version: 1, reason: '' }, 400);
  await o.call('boss', { action: 'account_reopen', month, version: 1, reason: '빠진 수입' });
  await o.call('money', shut[0]);
  await close(409, 1); await close(200, 2);
});

test('an expense paid after its fiscal year follows the month shown in the books', async t => {
  const o = office(t), y = year - 2; o.project('P', y); o.line('food', 'P', '급식비', '보조금', 1000);
  const late = o.legacy('food', y + 1 + '-01-05', 30), a = await o.bank('가'), b = await o.bank('나');
  await o.call('money', { action: 'bank_assign', docId: late, bankId: a });
  await o.call('money', { action: 'account_close', month: y + '-12', version: 0 });
  await o.call('money', { action: 'bank_assign', docId: late, bankId: b }, 409);
  // 마감한 뒤 통장을 쓰기 시작해도 옛 거래에 통장을 정할 수 있다.
  const q = office(t); q.project('P', y); const got = q.income('P', y + '-01-10', '보조금', '보조금 수입', 700);
  await q.call('money', { action: 'account_close', month: y + '-01', version: 0 });
  const bank = await q.bank('가'); await q.call('money', { action: 'bank_assign', docId: got, bankId: bank });
  await q.call('money', { action: 'bank_assign', docId: got, bankId: await q.bank('나') }, 409);
});

test('payees check the business number, and only accounting staff of the institution see them', async t => {
  assert.ok(validBizNo('1234567891')); assert.ok(!validBizNo('1234567890')); assert.ok(!validBizNo('12345'));
  const o = office(t), save = (b, status = 200, who = 'money') => o.call(who, { action: 'party_save', name: '햇살서점', ...b }, status);
  await save({ bizNo: '123-45-67890' }, 400); await save({ number: '계좌' }, 400); await save({ donorKind: '친구' }, 400); await save({}, 403, 'worker');
  await save({ bizNo: '123-45-67891', bank: '은행', number: '1-2' }); await save({}, 409);
  const [p] = (await o.view('money')).treasury.parties; assert.equal(p.biz_no, '1234567891');
  await save({ id: p.id, version: 1, name: '햇살책방', hidden: true }); await save({ id: p.id, version: 1 }, 409);
  for (const who of ['lead', 'worker']) assert.equal((await o.view(who)).treasury, null);
  assert.deepEqual((await o.view('alien', 'other')).treasury.parties, []);
  for (const b of [{ action: 'bank_report', year }, { action: 'statutory_report', year }]) await o.call('worker', b, 403);
});

test('the statutory charts keep every article of the rule in order', () => {
  // 별표 3~6, 9, 10의 목 개수와 처음·끝 번호.
  const shape = Object.values(charts).flatMap(c => [c.income, c.expense]).map(x => [x.length, new Set(x.map(y => y.code)).size, x[0].code, x.at(-1).code]);
  assert.deepEqual(shape, [[18, 18, '111', '813'], [26, 26, '111', '712'], [20, 20, '111', '1013'], [49, 49, '111', '812'], [31, 31, '112', '1112'], [36, 36, '111', '1012']]);
  for (const c of Object.values(charts)) for (const list of [c.income, c.expense]) for (const x of list) assert.ok(x.code.startsWith(x.hang[0]) || x.hang[0] === '32', x.code + ' ' + x.hang[0]);
  assert.deepEqual([guessClass('지정후원금'), guessClass('시군구보조금'), guessClass('자부담')], ['gift', 'grant', 'own']);
  assert.equal(guessCode('center', 'expense', '사무비 / 공공요금'), '133');
  assert.equal(guessCode('center', 'expense', '프로그램비'), '');
  assert.deepEqual([guessCode('center', 'expense', '사업비 / 회의비'), guessCode('center', 'expense', '사무비 / 회의비'), guessCode('facility', 'expense', '사업비 / 회의비')], ['311', '123', '']);
});

test('the statutory settlement keeps every won of the plain settlement', async t => {
  const o = office(t), y = year - 1; o.project('P', y);
  o.line('pay', 'P', '사무비 / 급여', '보조금', 900); o.line('meal', 'P', '사업비 / 급식비', '후원금', 300, 250); o.line('trip', 'P', '사업비 / 나들이', '보조금', 100, 150); o.line('odd', 'P', '이름 모를 과목', '자부담', 40);
  o.income('P', y + '-01-10', '보조금', '보조금 수입', 1000); o.income('P', y + '-01-11', '후원금', '후원금 수입', 200); o.legacy('pay', y + '-02-01', 800); o.legacy('meal', y + '-02-02', 120); o.legacy('odd', y + '-02-03', 7);
  for (const [id, lineId, delta] of [['c1', 'meal', -50], ['c2', 'trip', 50]]) o.run('INSERT INTO budget_changes(id,org_id,line_id,delta,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?)', id, org, lineId, delta, '전용 12345678 / 나들이 확대', 'money', y + '-06-01T00:00:00.000Z');
  await o.call('money', { action: 'ledger_opening_save', year: y, before: [], rows: [{ fund: '보조금', amount: 30 }, { fund: '후원금', amount: 20 }] });
  await o.call('money', { action: 'party_save', name: '구청', donorKind: '공공기관' });
  await o.call('money', { action: 'bank_save', name: '후원 통장', fund: '후원금', number: '1-2' });
  let r = await o.call('money', { action: 'statutory_report', year: y });
  assert.deepEqual([r.chart, r.version, r.accounts.find(x => x.account === '사무비 / 급여').guess.center], ['', 0, '111']);
  const codes = [['income', '보조금 수입', '313'], ['income', '후원금 수입', '412'], ['expense', '사무비 / 급여', '111'], ['expense', '사업비 / 급식비', '311'], ['expense', '사업비 / 나들이', '311'], ['expense', '이름 모를 과목', '']].map(([type, account, code]) => ({ type, account, code }));
  const save = (b, status = 200, who = 'money') => o.call(who, { action: 'statutory_save', version: 0, chart: 'center', codes, funds: [{ fund: '후원금', class: 'gift' }], ...b }, status);
  await save({ chart: 'none' }, 400); await save({ codes: [{ type: 'expense', account: '가', code: '999' }] }, 400); await save({ funds: [{ fund: '가', class: 'x' }] }, 400); await save({}, 403, 'worker');
  await save({}); await save({}, 409);
  r = await o.call('money', { action: 'statutory_report', year: y });
  const plain = (await o.call('money', { action: 'ledger_report', year: y })).settlement;
  for (const type of ['income', 'expense']) assert.deepEqual(r[type].total.total.slice(0, 2), [plain[type].total.budget, plain[type].total.actual]);
  const find = (type, code) => r[type].gwan.flatMap(g => g.hang.flatMap(h => h.mok)).filter(m => m.code === code);
  assert.deepEqual([find('income', '711')[0].cells.grant[1], find('income', '712')[0].cells.gift[1], find('income', '313')[0].cells.grant], ['30', '20', ['0', '1000', '1000']]);
  assert.deepEqual(find('expense', '311').map(m => [m.name, m.cells.gift, m.cells.grant]), [['급식비', ['250', '120', '-130'], ['0', '0', '0']], ['나들이', ['0', '0', '0'], ['150', '0', '-150']]]);
  assert.deepEqual(r.expense.loose.map(x => [x.account, x.cells.own]), [['이름 모를 과목', ['40', '7', '-33']]]);
  assert.deepEqual(r.moved.map(x => [x.account, x.delta]), [['사업비 / 급식비', -50], ['사업비 / 나들이', 50]]);
  assert.deepEqual([r.gifts[0].map(x => [x.donor, x.amount]), r.gifts[1].map(x => x.amount), r.giftBanks.map(x => x.name)], [[['공공기관', '200']], ['120'], ['후원 통장']]);
  // 다른 해의 짝은 남고, 과목표를 바꾸면 모두 지운다.
  await save({ version: 1, codes: [{ type: 'expense', account: '새 과목', code: '712' }] });
  assert.equal(o.get('SELECT count(*) n FROM account_codes').n, 6);
  await save({ version: 2, chart: 'care', codes: [] });
  assert.equal(o.get('SELECT count(*) n FROM account_codes').n, 0);
  assert.equal(buildStatutory({ chart: 'care', type: 'income', rows: [], codes: [], classes: [] }).total.total[1], '0');
});
