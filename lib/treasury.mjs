// 통장, 거래처, 회계 월 마감. 마감한 달은 DB 트리거가 분개·이체·통장 지정·이월금을 막는다.
import { registerBackupTable } from './backup.mjs';
import { validDay } from './work-rules.mjs';

const text = names => Object.fromEntries(names.split(' ').map(x => [x, 'text']));
registerBackupTable('bank_accounts', { columns: { ...text('id org_id name bank number fund'), closed: 'integer', version: 'integer', created_at: 'text' }, key: ['id'] });
registerBackupTable('bank_openings', { columns: { ...text('org_id'), year: 'integer', bank_id: 'text', amount: 'integer' }, key: ['year', 'bank_id'] });
registerBackupTable('entry_banks', { columns: text('org_id doc_id bank_id'), key: ['doc_id'] });
registerBackupTable('bank_transfers', { columns: { ...text('id org_id day from_id to_id'), amount: 'integer', ...text('note actor_id created_at') }, key: ['id'] });
registerBackupTable('parties', { columns: { ...text('id org_id name biz_no owner phone bank number holder donor_kind note'), hidden: 'integer', version: 'integer' }, key: ['id'] });
registerBackupTable('account_closures', { columns: { ...text('org_id month status'), version: 'integer', ...text('actor_id changed_at reason') }, key: ['month'] });

// 별지 제19호서식의 후원자 구분.
export const donorKinds = ['개인', '영리법인', '비영리법인', '민간단체', '국가기관', '공공기관', '소관법인'];
const canPost = m => ['admin', 'finance'].includes(m.role);
const allowed = "EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role IN ('admin','finance'))";
const openBank = 'EXISTS(SELECT 1 FROM bank_accounts WHERE org_id=? AND id=? AND closed=0)';
const actions = ['bank_save', 'bank_opening_save', 'bank_assign', 'bank_transfer', 'bank_transfer_delete', 'bank_report', 'party_save', 'account_close', 'account_reopen'];

// 한 해의 지급·수납. 결의서 없이 집행한 옛 지출도 넣고, 그 날짜는 장부(ledgers.mjs)처럼 회계연도 안으로 맞춘다.
const moves = `SELECT j.doc_id,d.title,j.entry_date AS day,CASE WHEN j.expense_id IS NULL THEN j.amount ELSE -j.amount END AS amount,r.fund,r.account,r.party,j.created_at,b.bank_id
    FROM journal j JOIN resolutions r ON r.org_id=j.org_id AND r.doc_id=j.doc_id JOIN documents d ON d.org_id=j.org_id AND d.id=j.doc_id
    JOIN projects p ON p.org_id=r.org_id AND p.id=r.project_id LEFT JOIN entry_banks b ON b.org_id=j.org_id AND b.doc_id=j.doc_id WHERE j.org_id=? AND p.year=?
  UNION ALL SELECT e.doc_id,d.title,max(p.year||'-01-01',min(p.year||'-12-31',date(e.paid_at,'+9 hours'))),-e.amount,l.fund,l.account,'',e.paid_at,b.bank_id
    FROM expenses e JOIN documents d ON d.org_id=e.org_id AND d.id=e.doc_id JOIN budget_lines l ON l.org_id=e.org_id AND l.id=e.line_id JOIN projects p ON p.org_id=l.org_id AND p.id=l.project_id
    LEFT JOIN entry_banks b ON b.org_id=e.org_id AND b.doc_id=e.doc_id
    WHERE e.org_id=? AND p.year=? AND e.paid_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM journal j WHERE j.org_id=e.org_id AND j.expense_id=e.id)`;

export function validBizNo(value) {
  if (!/^\d{10}$/.test(value)) return false;
  const n = [...value].map(Number), sum = [1, 3, 7, 1, 3, 7, 1, 3].reduce((t, k, i) => t + n[i] * k, 0) + Math.floor(n[8] * 5 / 10) + n[8] * 5;
  return (10 - sum % 10) % 10 === n[9];
}

export async function treasuryData({ all, org, m }) {
  if (!canPost(m)) return { treasury: null };
  return { treasury: {
    banks: await all('SELECT id,name,bank,number,fund,closed,version FROM bank_accounts WHERE org_id=? ORDER BY closed,created_at,name', org),
    parties: await all('SELECT id,name,biz_no,owner,phone,bank,number,holder,donor_kind,note,hidden,version FROM parties WHERE org_id=? ORDER BY hidden,name', org),
    closures: await all('SELECT month,status,version,actor_id,changed_at,reason FROM account_closures WHERE org_id=? ORDER BY month DESC LIMIT 240', org),
  } };
}

export async function treasuryAction(b, { q, one, all, db, org, m, user, now, uuid, fail, required, result }) {
  if (!actions.includes(b.action)) return null;
  if (!canPost(m)) fail(403, '관리자와 회계 담당자만 통장과 거래처를 다룰 수 있습니다.');
  const time = now(), today = new Date(Date.parse(time) + 32400000).toISOString().slice(0, 10);
  const optional = (x, n, label) => x === undefined || x === '' ? '' : required(x, n, label);
  const log = (action, detail, doc = null) => q('INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1', uuid(), org, user.id, doc, action, detail, time);
  const yearOf = x => Number.isInteger(x) && x >= 2000 && x <= 2100 ? x : fail(400, '회계연도를 확인해 주세요.');
  const money = (x, min) => /^-?\d{1,13}$/.test(String(x ?? '')) && Number(x) >= min && Number(x) <= 1e12 ? Number(x) : fail(400, '금액은 원 단위 숫자로 넣어 주세요.');
  const stale = '다른 직원이 먼저 바꿨습니다. 새로고침해 주세요.';
  const save = async (list, message = stale) => {
    let first;
    try { [first] = await db.batch(list); } catch (e) { if (/UNIQUE constraint failed: (bank_accounts|parties)/.test(e?.message)) fail(409, '같은 이름이 이미 있습니다. 새로고침해 주세요.'); throw e; }
    if (!first.meta.changes) fail(409, message);
    return result({ ok: true });
  };

  if (b.action === 'bank_report') {
    const year = yearOf(b.year), month = b.month ?? 0;
    if (!Number.isInteger(month) || month < 0 || month > 12) fail(400, '조회할 달을 확인해 주세요.');
    const [banks, openings, entries, transfers, funds] = (await db.batch([
      q('SELECT id,name,bank,number,fund,closed FROM bank_accounts WHERE org_id=? ORDER BY closed,created_at,name', org),
      q('SELECT bank_id,amount FROM bank_openings WHERE org_id=? AND year=?', org, year),
      q(moves, org, year, org, year),
      q('SELECT id,day,from_id,to_id,amount,note,created_at FROM bank_transfers WHERE org_id=? AND day BETWEEN ? AND ?', org, year + '-01-01', year + '-12-31'),
      q('SELECT amount FROM ledger_openings WHERE org_id=? AND year=?', org, year),
    ])).map(x => x.results);
    return result({ ...buildBankBooks({ year, month, banks, openings, entries, transfers, funds }), generated_at: time });
  }

  if (b.action === 'bank_save') {
    const name = required(b.name, 40, '통장 이름'), bank = optional(b.bank, 40, '은행'), number = optional(b.number, 40, '계좌번호'), fund = optional(b.fund, 80, '재원'), closed = b.closed ? 1 : 0;
    if (number && !/^[\d -]+$/.test(number)) fail(400, '계좌번호는 숫자와 붙임표로 적어 주세요.');
    const id = b.id ? required(b.id, 80, '통장') : uuid();
    if (await one('SELECT 1 FROM bank_accounts WHERE org_id=? AND name=? AND id<>?', org, name, id)) fail(409, '같은 이름의 통장이 있습니다.');
    if (!b.id && (await one('SELECT count(*) n FROM bank_accounts WHERE org_id=?', org)).n >= 50) fail(400, '통장은 50개까지 넣을 수 있습니다.');
    return await save([b.id
      ? q(`UPDATE bank_accounts SET name=?,bank=?,number=?,fund=?,closed=?,version=version+1 WHERE org_id=? AND id=? AND version=? AND ${allowed}`, name, bank, number, fund, closed, org, id, b.version, org, user.id)
      : q(`INSERT INTO bank_accounts SELECT ?,?,?,?,?,?,0,1,? WHERE ${allowed}`, id, org, name, bank, number, fund, time, org, user.id), log(b.id ? '통장 정보 고침' : '통장 등록', name)]);
  }

  if (b.action === 'bank_opening_save') {
    const year = yearOf(b.year), bankId = required(b.bankId, 80, '통장'), amount = money(b.amount, -1e12), before = b.before === '' || b.before === null || b.before === undefined ? null : money(b.before, -1e12);
    return await save([q(`INSERT INTO bank_openings SELECT ?,?,?,? WHERE ${allowed} AND EXISTS(SELECT 1 FROM bank_accounts WHERE org_id=? AND id=?)
        AND (SELECT amount FROM bank_openings WHERE org_id=? AND year=? AND bank_id=?) IS ?
      ON CONFLICT(org_id,year,bank_id) DO UPDATE SET amount=excluded.amount`, org, year, bankId, amount, org, user.id, org, bankId, org, year, bankId, before), log('통장 이월금 저장', JSON.stringify({ year, bankId, before, amount }))]);
  }

  if (b.action === 'bank_assign') {
    const docId = required(b.docId, 80, '거래'), bankId = required(b.bankId, 80, '통장');
    return await save([q(`INSERT INTO entry_banks SELECT ?,?,? WHERE ${allowed} AND ${openBank} AND (EXISTS(SELECT 1 FROM journal WHERE org_id=? AND doc_id=?)
        OR EXISTS(SELECT 1 FROM expenses e WHERE e.org_id=? AND e.doc_id=? AND e.paid_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM journal j WHERE j.org_id=e.org_id AND j.expense_id=e.id)))
      ON CONFLICT(org_id,doc_id) DO UPDATE SET bank_id=excluded.bank_id`, org, docId, bankId, org, user.id, org, bankId, org, docId, org, docId), log('거래 통장 지정', bankId, docId)], '지급·수납한 거래와 쓰고 있는 통장을 골라 주세요.');
  }

  if (b.action === 'bank_transfer') {
    const day = b.day, from = required(b.fromId, 80, '보내는 통장'), to = required(b.toId, 80, '받는 통장'), amount = money(b.amount, 1), note = optional(b.note, 100, '메모');
    if (!validDay(day) || day < '2000-01-01' || day > today) fail(400, '옮긴 날을 확인해 주세요. 오늘 이후 날짜는 넣을 수 없습니다.');
    if (from === to) fail(400, '서로 다른 통장을 골라 주세요.');
    return await save([q(`INSERT INTO bank_transfers SELECT ?,?,?,?,?,?,?,?,? WHERE ${allowed} AND ${openBank} AND ${openBank}`, uuid(), org, day, from, to, amount, note, user.id, time, org, user.id, org, from, org, to),
      log('통장 간 이체 기록', JSON.stringify({ day, from, to, amount }))], '쓰고 있는 통장을 골라 주세요.');
  }
  if (b.action === 'bank_transfer_delete') {
    const id = required(b.id, 80, '이체'), old = await one('SELECT day,from_id,to_id,amount FROM bank_transfers WHERE org_id=? AND id=?', org, id);
    if (!old) fail(404, '이체 기록을 찾을 수 없습니다.');
    return await save([q(`DELETE FROM bank_transfers WHERE org_id=? AND id=? AND ${allowed}`, org, id, org, user.id), log('통장 간 이체 삭제', JSON.stringify(old))]);
  }

  if (b.action === 'party_save') {
    const name = required(b.name, 100, '거래처 이름'), bizNo = optional(b.bizNo, 14, '사업자등록번호').replace(/[\s-]/g, ''), number = optional(b.number, 40, '계좌번호');
    if (bizNo && !validBizNo(bizNo)) fail(400, '사업자등록번호가 올바르지 않습니다. 숫자 열 자리를 다시 확인해 주세요.');
    if (number && !/^[\d -]+$/.test(number)) fail(400, '계좌번호는 숫자와 붙임표로 적어 주세요.');
    const donor = b.donorKind || '';
    if (donor && !donorKinds.includes(donor)) fail(400, '후원자 구분을 확인해 주세요.');
    const rest = [bizNo, optional(b.owner, 40, '대표자'), optional(b.phone, 30, '연락처'), optional(b.bank, 40, '은행'), number, optional(b.holder, 60, '예금주'), donor, optional(b.note, 300, '메모'), b.hidden ? 1 : 0];
    const id = b.id ? required(b.id, 80, '거래처') : uuid();
    if (await one('SELECT 1 FROM parties WHERE org_id=? AND name=? AND id<>?', org, name, id)) fail(409, '같은 이름의 거래처가 있습니다.');
    return await save([b.id
      ? q(`UPDATE parties SET name=?,biz_no=?,owner=?,phone=?,bank=?,number=?,holder=?,donor_kind=?,note=?,hidden=?,version=version+1 WHERE org_id=? AND id=? AND version=? AND ${allowed}`, name, ...rest, org, id, b.version, org, user.id)
      : q(`INSERT INTO parties SELECT ?,?,?,?,?,?,?,?,?,?,?,?,1 WHERE ${allowed}`, id, org, name, ...rest, org, user.id), log(b.id ? '거래처 고침' : '거래처 등록', name)]);
  }

  // 월 마감. 다시 여는 것은 관리자만 한다.
  const closing = b.action === 'account_close', month = required(b.month, 7, '마감할 달'), reason = closing ? optional(b.reason, 300, '메모') : required(b.reason, 300, '다시 여는 까닭');
  if (!closing && m.role !== 'admin') fail(403, '마감한 달은 기관 관리자만 다시 열 수 있습니다.');
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month) || month >= today.slice(0, 7)) fail(400, '지난 달까지만 마감할 수 있습니다.');
  if (!Number.isInteger(b.version) || b.version < 0) fail(400, '최신 마감 상태를 확인해 주세요.');
  // 통장을 쓰는 기관은 그 달의 모든 거래에 통장이 정해져 있어야 한다.
  const year = Number(month.slice(0, 4)), guard = closing ? `AND (NOT EXISTS(SELECT 1 FROM bank_accounts WHERE org_id=? AND closed=0) OR NOT EXISTS(SELECT 1 FROM (${moves}) x WHERE x.bank_id IS NULL AND substr(x.day,1,7)=?))` : '';
  return await save([q(`INSERT INTO account_closures(org_id,month,status,version,actor_id,changed_at,reason) SELECT ?,?,?,?,?,?,?
      WHERE EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role IN (${closing ? "'admin','finance'" : "'admin'"}))
      AND ?=coalesce((SELECT version FROM account_closures WHERE org_id=? AND month=?),0) AND ?=coalesce((SELECT status FROM account_closures WHERE org_id=? AND month=?),'open') ${guard}
    ON CONFLICT(org_id,month) DO UPDATE SET status=excluded.status,version=excluded.version,actor_id=excluded.actor_id,changed_at=excluded.changed_at,reason=excluded.reason`,
  org, month, closing ? 'closed' : 'open', b.version + 1, user.id, time, reason, org, user.id, b.version, org, month, closing ? 'open' : 'closed', org, month, ...(closing ? [org, org, year, org, year, month] : [])),
  log(closing ? '회계 월 마감' : '회계 월 다시 열기', month + (reason ? ' · ' + reason : ''))], closing ? '통장을 정하지 않은 거래가 있거나 이미 마감한 달입니다. 통장별 출납에서 확인해 주세요.' : stale);
}

// 통장별 출납. DB를 보지 않는다. 통장을 정하지 않은 거래는 따로 모은다.
export function buildBankBooks({ year, month = 0, banks, openings, entries, transfers, funds }) {
  const first = year + '-' + String(month || 1).padStart(2, '0'), last = year + '-' + String(month || 12).padStart(2, '0'), at = x => x.day.slice(0, 7);
  const names = new Map(banks.map(x => [x.id, x.name])), sum = list => list.reduce((n, x) => n + BigInt(x.amount), 0n), given = new Map(openings.map(x => [x.bank_id, x.amount]));
  const order = (a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
  const shown = x => at(x) >= first && at(x) <= last;
  const books = banks.map(bank => {
    const list = [...entries.filter(e => e.bank_id === bank.id), ...transfers.flatMap(t => [
      ...(t.from_id === bank.id ? [{ ...t, transfer: t.id, amount: -t.amount, title: (names.get(t.to_id) ?? '다른 통장') + '(으)로 옮김', party: t.note }] : []),
      ...(t.to_id === bank.id ? [{ ...t, transfer: t.id, title: (names.get(t.from_id) ?? '다른 통장') + '에서 옮겨 옴', party: t.note }] : [])])].sort(order);
    const start = BigInt(given.get(bank.id) ?? 0) + sum(list.filter(x => at(x) < first));
    let balance = start;
    const rows = list.filter(shown).map(x => ({ doc_id: x.transfer ? null : x.doc_id, transfer: x.transfer ?? null, day: x.day, title: x.title, party: x.party, fund: x.fund ?? '', account: x.account ?? '', amount: String(x.amount), balance: String(balance += BigInt(x.amount)) }));
    const part = sign => String(rows.reduce((n, x) => { const v = BigInt(x.amount); return sign * Number(v > 0n ? 1 : -1) > 0 ? n + (v < 0n ? -v : v) : n; }, 0n));
    return { ...bank, start_of_year: given.has(bank.id) ? String(given.get(bank.id)) : null, opening: String(start), income: part(1), expense: part(-1), closing: String(balance), rows };
  });
  const loose = entries.filter(e => !names.has(e.bank_id)).sort(order), until = entries.filter(e => at(e) <= last);
  const total = books.reduce((n, x) => n + BigInt(x.closing), 0n), book = sum(funds) + sum(until);
  return { year, month, banks: books, unassigned: loose.filter(shown).map(x => ({ doc_id: x.doc_id, day: x.day, title: x.title, party: x.party, fund: x.fund, account: x.account, amount: String(x.amount) })),
    unassignedCount: loose.length, total: String(total), book: String(book), gap: String(total - book) };
}
