// 법정 결산 서류. 「사회복지법인 및 사회복지시설 재무ㆍ회계 규칙」(보건복지부령 제928호, 2023. 1. 1. 시행)의 별표와 별지 서식을 따른다.
// 기관이 쓰는 과목 이름은 그대로 두고, 결산서를 만들 때만 법정 목에 짝짓는다.
import { registerBackupTable } from './backup.mjs';
import { ledgerAction, carryAccount } from './ledgers.mjs';

registerBackupTable('account_charts', { columns: { org_id: 'text', chart: 'text', version: 'integer' }, key: ['org_id'] });
registerBackupTable('account_codes', { columns: { org_id: 'text', type: 'text', account: 'text', code: 'text' }, key: ['type', 'account'] });
registerBackupTable('fund_classes', { columns: { org_id: 'text', fund: 'text', class: 'text' }, key: ['fund'] });

// "관번호 관이름 > 항번호 항이름 > 목번호 목이름, ..." 한 줄이 한 항이다. ○○가 든 목은 기관이 이름을 정하는 목이다.
const parse = source => source.trim().split('\n').flatMap(line => {
  const [gwan, hang, moks] = line.split('>').map(x => x.trim()), split = x => { const i = x.indexOf(' '); return [x.slice(0, i), x.slice(i + 1)]; };
  return moks.split(',').map(x => { const [code, name] = split(x.trim()); return { code, name, gwan: split(gwan), hang: split(hang) }; });
});
const grant = n => `국고보조금, ${n}2 시·도 보조금, ${n}3 시·군·구 보조금, ${n}4 기타 보조금`;
const office = `01 사무비 > 11 인건비 > 111 급여, 112 제수당, 113 일용잡급, 115 퇴직금 및 퇴직적립금, 116 사회보험 부담금, 117 기타후생경비
01 사무비 > 12 업무추진비 > 121 기관운영비, 122 직책보조비, 123 회의비`;
const build = '02 재산조성비 > 21 시설비 > 211 시설비, 212 자산취득비, 213 시설장비유지비';
export const charts = {
  center: { name: '복지관 등 (별표 5·6)', who: '사회복지관, 노인복지관, 장애인 지역사회재활시설, 다함께돌봄센터, 지역아동센터', carry: ['711', '712'], income: parse(`
01 사업수입 > 11 사업수입 > 111 ○○수입
02 과년도수입 > 21 과년도수입 > 211 과년도수입
03 보조금수입 > 31 보조금수입 > 311 ${grant(31)}
04 후원금수입 > 41 후원금수입 > 411 지정후원금, 412 비지정후원금
05 차입금 > 51 차입금 > 511 금융기관 차입금, 512 기타차입금
06 전입금 > 61 전입금 > 611 법인전입금, 612 법인전입금(후원금)
07 이월금 > 71 이월금 > 711 전년도이월금, 712 전년도이월금(후원금), 713 ○○ 이월사업비
08 잡수입 > 81 잡수입 > 811 불용품매각대, 812 기타예금이자수입, 813 기타잡수입`), expense: parse(`
${office}
01 사무비 > 13 운영비 > 131 여비, 132 수용비 및 수수료, 133 공공요금, 134 제세공과금, 135 차량비, 136 연료비, 137 기타운영비
${build}
03 사업비 > 31 사업비 > 311 ○○사업비
04 과년도지출 > 41 과년도지출 > 411 과년도지출
05 상환금 > 51 부채상환금 > 511 원금상환금, 512 이자지급금
06 잡지출 > 61 잡지출 > 611 잡지출
07 예비비 및 기타 > 71 예비비 및 기타 > 711 예비비, 712 반환금`) },
  facility: { name: '일반 시설 (별표 3·4)', who: '생활시설 등 아래 두 가지에 들지 않는 시설', carry: ['911', '912'], income: parse(`
01 입소자부담금수입 > 11 입소비용수입 > 111 ○○비용수입
02 사업수입 > 21 사업수입 > 211 ○○사업수입
03 과년도수입 > 31 과년도수입 > 311 과년도수입
04 보조금수입 > 41 보조금수입 > 411 ${grant(41)}
05 후원금수입 > 51 후원금수입 > 511 지정후원금, 512 비지정후원금
06 요양급여수입 > 61 요양급여수입 > 611 장기요양급여수입
07 차입금 > 71 차입금 > 711 금융기관 차입금, 712 기타차입금
08 전입금 > 81 전입금 > 811 법인전입금, 812 법인전입금(후원금)
09 이월금 > 91 이월금 > 911 전년도이월금, 912 전년도이월금(후원금), 913 ○○ 이월사업비
10 잡수입 > 101 잡수입 > 1011 불용품매각대, 1012 기타예금이자수입, 1013 기타잡수입`), expense: parse(`
${office}
01 사무비 > 13 운영비 > 131 여비, 132 수용비 및 수수료, 133 공공요금, 134 제세공과금, 135 차량비, 136 기타운영비
${build}
03 사업비 > 31 운영비 > 311 생계비, 312 수용기관경비, 313 피복비, 314 의료비, 315 장의비, 316 직업재활비, 317 자활사업비, 318 특별급식비, 319 연료비
03 사업비 > 32 교육비 > 321 수업료, 322 학용품비, 323 도서구입비, 324 교통비, 325 급식비, 326 학습지원비, 327 수학여행비, 328 교복비, 329 이미용비, 330 기타교육비
03 사업비 > 33 ○○사업비 > 331 의료재활사업비, 332 사회심리재활사업비, 333 교육재활사업비, 334 직업재활사업비, 335 ○○사업비
04 전출금 > 41 전출금 > 411 법인회계전출금
05 과년도지출 > 51 과년도지출 > 511 과년도지출
06 상환금 > 61 부채상환금 > 611 원금상환금, 612 이자지불금
07 잡지출 > 71 잡지출 > 711 잡지출
08 예비비 및 기타 > 81 예비비 및 기타 > 811 예비비, 812 반환금`) },
  care: { name: '노인장기요양기관 (별표 9·10)', who: '노인요양시설, 재가장기요양기관', carry: ['911', '912'], income: parse(`
01 입소자(이용자)부담금수입 > 11 입소(이용)비용수입 > 112 본인부담금수입, 113 식재료비수입, 114 상급침실이용료, 115 이미용비, 116 기타비급여수입
02 사업수입 > 21 사업수입 > 211 ○○사업수입
03 과년도수입 > 31 과년도수입 > 311 과년도수입
04 보조금수입 > 41 보조금수입 > 411 ${grant(41)}
05 후원금수입 > 51 후원금수입 > 511 지정후원금, 512 비지정후원금
06 요양급여수입 > 61 요양급여수입 > 611 장기요양급여수입, 612 가산금 수입
07 차입금 > 71 차입금 > 711 금융기관 차입금, 712 기타차입금
08 전입금 > 81 전입금 > 811 법인전입금, 812 법인전입금(후원금), 813 기타전입금, 814 기타전입금(후원금)
09 이월금 > 91 이월금 > 911 전년도이월금, 912 전년도이월금(후원금), 913 전년도이월금(식재료비), 914 ○○ 이월사업비
10 잡수입 > 101 잡수입 > 1011 불용품매각대, 1012 기타예금이자수입, 1013 직원식재료비수입, 1014 기타잡수입
11 적립금 및 준비금(특별회계) > 111 운영충당 적립금 및 환경개선준비금 > 1111 운영충당적립금, 1112 시설환경개선준비금`), expense: parse(`
01 사무비 > 11 인건비 > 111 급여, 112 각종 수당, 113 일용잡급, 115 퇴직금 및 퇴직적립금, 116 사회보험 부담금
01 사무비 > 12 업무추진비 > 121 기관운영비, 122 직책보조비, 123 회의비
01 사무비 > 13 운영비 > 131 여비, 132 수용비 및 수수료, 133 공공요금 및 각종 세금공과금, 135 차량비, 136 임차료, 137 기타운영비
${build}
03 사업비 > 31 운영비 > 311 생계비, 312 수용기관경비, 314 의료비, 315 장의비
03 사업비 > 33 ○○사업비 > 331 프로그램사업비
03 사업비 > 34 복지용구취득비 > 341 대여용구 취득비, 342 판매용구 취득비
04 전출금 > 41 전출금 > 411 법인회계전출금, 412 기타전출금
05 과년도지출 > 51 과년도지출 > 511 과년도지출
06 상환금 > 61 부채상환금 > 611 원금상환금, 612 이자지불금
07 잡지출 > 71 잡지출 > 711 잡지출
08 예비비 및 기타 > 81 예비비 및 기타 > 811 예비비, 812 반환금
09 적립금 및 준비금 > 91 운영충당 적립금 및 환경개선준비금 > 911 운영충당적립금, 912 시설환경개선준비금
10 적립금 및 준비금 지출(특별회계) > 101 운영충당 적립금 지출 및 환경개선준비금 지출 > 1011 운영충당적립금 지출, 1012 시설환경개선준비금 지출`) },
};
export const fundClasses = { grant: '정부보조금', own: '시설부담금', gift: '후원금' };
const plain = x => x.replace(/[\s·ㆍ()]/g, '');

// 이름만 보고 고른 짝. 화면에 미리 채워 줄 뿐이고, 저장하기 전에는 결산서에 "확인 안 함"으로 알린다.
export function guessClass(fund) { return /후원|결연|기부/.test(fund) ? 'gift' : /보조|국고|국비|도비|시비|군비|구비|교부/.test(fund) ? 'grant' : 'own'; }
export function guessCode(chart, type, account) {
  const parts = account.split('/').map(plain), last = parts.at(-1), top = parts.length > 1 ? parts[0] : '';
  const all = charts[chart][type], under = top ? all.filter(x => [x.gwan[1], x.hang[1]].some(y => plain(y) === top)) : [];
  // "사업비 / 회의비"처럼 앞에 관이 적혀 있으면 그 관 안에서만 찾는다. 목이 하나뿐인 관이면 그 목이다.
  if (under.length === 1) return under[0].code;
  const own = under.length ? under : all, exact = own.find(x => plain(x.name) === last);
  if (exact) return exact.code;
  const near = own.filter(x => !x.name.includes('○○') && (last.includes(plain(x.name)) || last.length > 2 && plain(x.name).includes(last)));
  return near.length === 1 ? near[0].code : '';
}

// 결산 줄(재원·과목별)을 관·항·목으로 모은다. 금액은 문자열로 주고받는다.
export function buildStatutory({ chart, type, rows, codes, classes }) {
  const list = charts[chart][type], saved = new Map(codes.filter(x => x.type === type).map(x => [x.account, x.code])), kinds = new Map(classes.map(x => [x.fund, x.class]));
  const blank = () => ({ grant: [0n, 0n], own: [0n, 0n], gift: [0n, 0n] }), lines = new Map(), loose = new Map();
  const add = (to, cls, x) => { to[cls][0] += BigInt(x.budget); to[cls][1] += BigInt(x.actual); };
  for (const x of rows) {
    const cls = kinds.get(x.fund) ?? guessClass(x.fund), carry = type === 'income' && x.account === carryAccount;
    const mok = list.find(y => y.code === (carry ? charts[chart].carry[cls === 'gift' ? 1 : 0] : saved.get(x.account)));
    if (!mok) { if (!loose.has(x.account)) loose.set(x.account, blank()); add(loose.get(x.account), cls, x); continue; }
    const name = mok.name.includes('○○') ? x.account.split('/').pop().trim() : mok.name, key = list.indexOf(mok) * 1000 + '|' + name;
    if (!lines.has(key)) lines.set(key, { ...mok, name, at: list.indexOf(mok), cells: blank() });
    add(lines.get(key).cells, cls, x);
  }
  const sum = parts => parts.reduce((t, c) => { for (const k in t) { t[k][0] += c[k][0]; t[k][1] += c[k][1]; } return t; }, blank());
  // 칸마다 [예산, 결산, 증감]. 증감은 결산에서 예산을 뺀 값이다.
  const cells = c => { const all = Object.values(c).reduce((t, x) => [t[0] + x[0], t[1] + x[1]], [0n, 0n]); return Object.fromEntries([...Object.entries(c), ['total', all]].map(([k, [b, a]]) => [k, [String(b), String(a), String(a - b)]])); };
  const sorted = [...lines.values()].sort((a, b) => a.at - b.at || a.name.localeCompare(b.name, 'ko')), group = (items, key) => [...Map.groupBy(items, x => x[key][0]).values()];
  const gwan = group(sorted, 'gwan').map(g => ({ code: g[0].gwan[0], name: g[0].gwan[1], hang: group(g, 'hang').map(h => ({ code: h[0].hang[0], name: h[0].hang[1], mok: h.map(x => ({ code: x.code, name: x.name, cells: cells(x.cells) })), cells: cells(sum(h.map(x => x.cells))) })), cells: cells(sum(g.map(x => x.cells))) }));
  return { gwan, loose: [...loose].map(([account, c]) => ({ account, cells: cells(c) })), total: cells(sum([...sorted.map(x => x.cells), ...loose.values()])) };
}

export async function statutoryAction(b, ctx) {
  if (!['statutory_report', 'statutory_save'].includes(b.action)) return null;
  const { q, one, all, db, org, m, user, now, uuid, fail, result } = ctx;
  if (!['admin', 'finance'].includes(m.role)) fail(403, '관리자와 회계 담당자만 결산 서류를 다룰 수 있습니다.');
  const stored = await one('SELECT chart,version FROM account_charts WHERE org_id=?', org) ?? { chart: '', version: 0 };

  if (b.action === 'statutory_save') {
    if (!Object.hasOwn(charts, b.chart)) fail(400, '기관에 맞는 과목표를 골라 주세요.');
    const name = x => typeof x === 'string' && x.length >= 1 && x.length <= 100, bad = () => fail(400, '짝지은 과목을 확인해 주세요.');
    if (!Array.isArray(b.codes) || !Array.isArray(b.funds) || b.codes.length > 500 || b.funds.length > 100) bad();
    for (const x of b.codes) if (!['income', 'expense'].includes(x?.type) || !name(x.account) || x.code !== '' && !charts[b.chart][x.type].some(y => y.code === x.code)) bad();
    for (const x of b.funds) if (!name(x?.fund) || !Object.hasOwn(fundClasses, x.class)) bad();
    const id = uuid(), saved = 'EXISTS(SELECT 1 FROM audit WHERE org_id=? AND id=?)', codes = b.codes.filter(x => x.code);
    const [first] = await db.batch([
      q(`INSERT INTO account_charts SELECT ?,?,1 WHERE EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role IN ('admin','finance')) AND ?=coalesce((SELECT version FROM account_charts WHERE org_id=?),0)
        ON CONFLICT(org_id) DO UPDATE SET chart=excluded.chart,version=version+1`, org, b.chart, org, user.id, b.version, org),
      q('INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,NULL,?,?,? WHERE changes()=1', id, org, user.id, '결산서 과목 짝 저장', charts[b.chart].name + ' · 과목 ' + codes.length + '개', now()),
      // 과목표를 바꾸면 옛 번호는 뜻이 달라지므로 모두 지운다. 그대로면 이번에 보낸 과목만 바꾸고 다른 해의 짝은 남긴다.
      ...(stored.chart === b.chart ? b.codes.map(x => q(`DELETE FROM account_codes WHERE org_id=? AND type=? AND account=? AND ${saved}`, org, x.type, x.account, org, id)) : [q(`DELETE FROM account_codes WHERE org_id=? AND ${saved}`, org, org, id)]),
      ...codes.map(x => q(`INSERT OR REPLACE INTO account_codes SELECT ?,?,?,? WHERE ${saved}`, org, x.type, x.account, x.code, org, id)),
      ...b.funds.map(x => q(`INSERT OR REPLACE INTO fund_classes SELECT ?,?,? WHERE ${saved}`, org, x.fund, x.class, org, id)),
    ]);
    if (!first.meta.changes) fail(409, '다른 직원이 먼저 바꿨습니다. 새로고침해 주세요.');
    return result({ ok: true });
  }

  const ledger = await (await ledgerAction({ action: 'ledger_report', year: b.year, month: 0, fund: '' }, ctx)).json();
  const [codes, classes, moved] = [await all('SELECT type,account,code FROM account_codes WHERE org_id=?', org), await all('SELECT fund,class FROM fund_classes WHERE org_id=?', org),
    // 과목전용조서(별지 제6호). 전용은 사유 앞에 '전용 번호 / '를 붙여 남긴다(operations.mjs).
    await all(`SELECT l.id,l.account,l.fund,p.name AS project,l.original,l.current,c.delta,c.reason,date(c.created_at,'+9 hours') AS day,
        (SELECT coalesce(sum(e.amount),0) FROM expenses e WHERE e.org_id=l.org_id AND e.line_id=l.id AND e.paid_at IS NOT NULL) AS spent
      FROM budget_changes c JOIN budget_lines l ON l.org_id=c.org_id AND l.id=c.line_id JOIN projects p ON p.org_id=l.org_id AND p.id=l.project_id
      WHERE c.org_id=? AND p.year=? AND c.reason LIKE '전용 %' ORDER BY c.created_at,c.rowid`, org, b.year)];
  const chart = stored.chart || 'center', kinds = new Map(classes.map(x => [x.fund, x.class])), gift = fund => (kinds.get(fund) ?? guessClass(fund)) === 'gift';
  const names = type => [...new Set(ledger.settlement[type].rows.map(x => x.account))].filter(x => type !== 'income' || x !== carryAccount);
  const known = new Map(codes.map(x => [x.type + '|' + x.account, x.code]));
  const donors = new Map((await all('SELECT name,donor_kind FROM parties WHERE org_id=?', org)).map(x => [x.name, x.donor_kind]));
  return result({ year: b.year, chart: stored.chart, version: stored.version, charts: Object.entries(charts).map(([id, c]) => ({ id, name: c.name, who: c.who, income: c.income, expense: c.expense })), classes: fundClasses,
    accounts: ['income', 'expense'].flatMap(type => names(type).map(account => ({ type, account, code: known.get(type + '|' + account) ?? '', guess: Object.fromEntries(Object.keys(charts).map(c => [c, guessCode(c, type, account)])) }))),
    funds: ledger.funds.map(fund => ({ fund, class: kinds.get(fund) ?? '', guess: guessClass(fund) })),
    income: buildStatutory({ chart, type: 'income', rows: ledger.settlement.income.rows, codes, classes }), expense: buildStatutory({ chart, type: 'expense', rows: ledger.settlement.expense.rows, codes, classes }),
    moved, gifts: ['income', 'expense'].map(type => ledger.cash.rows.filter(x => x.type === type && gift(x.fund)).map(x => ({ day: x.date, title: x.title, party: x.party, amount: x.amount, fund: x.fund, account: x.account, donor: donors.get(x.party) ?? '' }))),
    giftBanks: (await all('SELECT name,bank,number,fund FROM bank_accounts WHERE org_id=? AND closed=0 ORDER BY created_at,name', org)).filter(x => x.fund && gift(x.fund)),
    generated_at: now() });
}
