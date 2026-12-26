// 공문 대장. 받은 공문은 결재 문서('공문 접수')로 올려 결재·공람·첨부·문서번호를 그대로 쓰고, 결재 없이 접수만 할 수도 있다.
// 대장에는 내가 볼 수 있는 공문만 나온다. 관리자와 기관이 정한 대장 담당자는 모두 본다.
import { registerBackupTable } from './backup.mjs';
import { approvalChainGuard, ownFinalGuard } from './admin-settings.mjs';
import { documentReadable, readerArgs } from './document-registry.mjs';
import { validDay } from './work-rules.mjs';

registerBackupTable('received_letters', { columns: { org_id: 'text', doc_id: 'text', received_on: 'text', sender: 'text', sender_no: 'text', method: 'text',
  due_on: 'text', handler_id: 'text', done_at: 'text?', done_by: 'text?', done_note: 'text' }, key: ['doc_id'] });
registerBackupTable('sent_letters', { columns: { org_id: 'text', doc_id: 'text', sent_on: 'text', receiver: 'text', method: 'text', note: 'text', actor_id: 'text', created_at: 'text' }, key: ['doc_id'] });

export const letterMethods = ['전자문서', '이메일', '팩스', '우편', '직접 전달'];
const actions = ['letter_receive', 'letter_assign', 'letter_done', 'letter_cancel', 'letter_sent', 'letter_book'];
const koreaDay = time => new Date(Date.parse(time) + 32400000).toISOString().slice(0, 10);
const number = "CASE WHEN r.doc_id IS NULL THEN NULL ELSE printf('%04d-%06d',r.year,r.sequence) END AS registration_number";
const registered = 'LEFT JOIN document_registrations r ON r.org_id=d.org_id AND r.doc_id=d.id';
// 기록할 수 있는 사람인지 쓰는 문장 안에서 다시 본다. Binds: user 세 번.
const keeper = `(d.author_id=? OR EXISTS(SELECT 1 FROM members k WHERE k.org_id=d.org_id AND k.user_id=? AND k.role='admin')
  OR EXISTS(SELECT 1 FROM org_settings ks,json_each(CASE WHEN json_valid(ks.body) THEN ks.body ELSE '{}' END,'$.letterClerks') kc WHERE ks.org_id=d.org_id AND kc.value=?))`;

// 공문 본문 맨 앞 표의 수신. 아직 보내지 않은 공문도 대장에 받을 곳이 나오게 한다.
export function letterReceiver(body) {
  const hit = /<tr><th>수신<\/th><td>((?:[^<]|<br>)*)<\/td><\/tr>/.exec(String(body ?? '').slice(0, 6000));
  return hit ? hit[1].replace(/<br>/g, ' ').replace(/&(amp|lt|gt|quot|#39);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[k])).trim() : '';
}

export async function letterAction(b, ctx) {
  if (!actions.includes(b.action)) return null;
  const { q, one, all, db, org, m, user, now, uuid, fail, required, result, validateApprovers, settings } = ctx;
  const optional = (x, n, label) => x === undefined || x === '' ? '' : required(x, n, label);
  const time = now(), today = koreaDay(time);
  const day = (x, label, last = '2100-12-31') => {
    if (!validDay(x) || x < '2000-01-01' || x > last) fail(400, label + '을 확인해 주세요.' + (last === today ? ' 오늘 이후 날짜는 넣을 수 없습니다.' : ''));
    return x;
  };
  const way = x => letterMethods.includes(x) ? x : fail(400, '주고받은 방법을 골라 주세요.');
  const log = (id, action, detail) => q('INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1', uuid(), org, user.id, id, action, detail, time);

  if (b.action === 'letter_book') {
    if (!Number.isInteger(b.year) || b.year < 2000 || b.year > 2100 || !['in', 'out'].includes(b.book)) fail(400, '조회할 해를 확인해 주세요.');
    // 접수번호가 이어지도록 접수한 해로 묶는다. 연초에 적은 지난해 공문이 이미 인쇄한 대장을 바꾸지 않는다.
    if (b.book === 'in') {
      return result({ book: 'in', year: b.year, rows: await all(`SELECT d.id,d.title,d.status,l.received_on,l.sender,l.sender_no,l.method,l.due_on,l.handler_id,l.done_at,l.done_by,l.done_note,${number}
        FROM received_letters l JOIN documents d ON d.org_id=l.org_id AND d.id=l.doc_id ${registered}
        WHERE l.org_id=? AND r.year=? AND ${documentReadable} ORDER BY r.sequence`, org, b.year, ...readerArgs(user, m)) });
    }
    // 해를 넘겨 보낸 공문은 보낸 해의 대장에 적는다. 아직 보내지 않은 공문은 결재가 끝난 해에 나온다.
    const rows = await all(`SELECT d.id,d.title,d.author_id,d.updated_at,substr(d.body,1,6000) AS body,s.sent_on,s.receiver,s.method,s.note,s.actor_id,${number}
      FROM documents d LEFT JOIN sent_letters s ON s.org_id=d.org_id AND s.doc_id=d.id ${registered}
      WHERE d.org_id=? AND d.kind='공문' AND d.status='approved' AND CAST(coalesce(substr(s.sent_on,1,4),strftime('%Y',d.updated_at,'+09:00')) AS INTEGER)=? AND ${documentReadable}
      ORDER BY coalesce(s.sent_on,date(d.updated_at,'+09:00')),r.year,r.sequence`, org, b.year, ...readerArgs(user, m));
    return result({ book: 'out', year: b.year, rows: rows.map(({ body, updated_at, ...x }) => ({ ...x, approved_on: koreaDay(updated_at), receiver: x.receiver ?? letterReceiver(body) })) });
  }

  if (b.action === 'letter_receive') {
    const title = required(b.title, 150, '제목'), sender = required(b.sender, 100, '보낸 곳'), senderNo = optional(b.senderNo, 60, '보낸 곳의 문서번호');
    const receivedOn = day(b.receivedOn, '받은 날', today), dueOn = b.dueOn ? day(b.dueOn, '처리 기한') : '', method = way(b.method), memo = optional(b.memo, 2000, '메모');
    if (dueOn && dueOn < receivedOn) fail(400, '처리 기한이 받은 날보다 이릅니다.');
    const handlerId = b.handlerId ? required(b.handlerId, 160, '담당자') : user.id;
    const handler = await one("SELECT name FROM members WHERE org_id=? AND user_id=? AND role<>'retired'", org, handlerId);
    if (!handler) fail(400, '담당자를 확인해 주세요.');
    // 결재선이 비어 있으면 접수만 한다. 이때는 올리는 순간 끝난 문서가 된다.
    if (!Array.isArray(b.approvers)) fail(400, '결재할 사람을 확인해 주세요.');
    const chain = b.approvers.length ? await validateApprovers(b.approvers) : [], encoded = JSON.stringify(chain), own = chain.length ? ownFinalGuard(chain, org, user.id) : { sql: '', args: [] };
    const id = uuid(), status = chain.length ? 'pending' : 'approved';
    const body = ['공문 접수', '보낸 곳: ' + sender, '문서번호: ' + senderNo, '받은 날: ' + receivedOn, '받은 방법: ' + method, '처리 기한: ' + dueOn, '담당자: ' + handler.name.replace(/\s+/g, ' '), memo].join('\n');
    const alive = "EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role<>'retired')", made = 'WHERE EXISTS(SELECT 1 FROM documents WHERE org_id=? AND id=?)';
    const [saved] = await db.batch([
      q(`INSERT INTO documents(id,org_id,author_id,title,kind,body,status,approvers,step,version,created_at,updated_at)
        SELECT ?,?,?,?,'공문 접수',?,?,?,0,1,?,? WHERE ${alive} AND ${alive}${chain.length ? ` AND (${approvalChainGuard})${own.sql}` : ''}`,
      id, org, user.id, title, body, status, encoded, time, time, org, user.id, org, handlerId, ...(chain.length ? [encoded, org, ...own.args] : [])),
      log(id, chain.length ? '문서 상신' : '공문 접수', ''),
      q(`INSERT INTO received_letters(org_id,doc_id,received_on,sender,sender_no,method,due_on,handler_id,done_note) SELECT ?,?,?,?,?,?,?,?,'' ${made}`, org, id, receivedOn, sender, senderNo, method, dueOn, handlerId, org, id),
      // 담당자는 결재가 끝나기 전에도 읽을 수 있다. 참조로 넣어 새 문서 알림도 함께 받는다.
      ...(handlerId === user.id ? [] : [q(`INSERT INTO document_shares(org_id,doc_id,user_id,kind,added_by,created_at,read_at) SELECT ?,?,?,'cc',?,?,NULL ${made}`, org, id, handlerId, user.id, time, org, id)]),
      ...ctx.attach(id),
    ]);
    if (!saved.meta.changes) fail(409, '직원이나 결재자 정보가 바뀌었습니다. 새로고침한 뒤 다시 골라 주세요.');
    return result({ id }, 201);
  }

  const id = required(b.docId, 80, '문서 번호');
  const d = await one(`SELECT d.id,d.kind,d.status,d.author_id,d.version,l.handler_id,l.done_at,s.sent_on FROM documents d
    LEFT JOIN received_letters l ON l.org_id=d.org_id AND l.doc_id=d.id LEFT JOIN sent_letters s ON s.org_id=d.org_id AND s.doc_id=d.id
    WHERE d.org_id=? AND d.id=? AND d.kind IN ('공문','공문 접수') AND ${documentReadable}`, org, id, ...readerArgs(user, m));
  if (!d || (d.kind === '공문') !== (b.action === 'letter_sent')) fail(404, '공문을 찾을 수 없습니다.');
  const keeps = d.author_id === user.id || m.role === 'admin' || settings.letterClerks.includes(user.id), handles = d.handler_id === user.id;
  if (!keeps && !(handles && ['letter_done', 'letter_assign'].includes(b.action))) fail(403, '이 공문을 올린 직원과 공문 대장 담당자, 기관 관리자만 할 수 있습니다.');
  if (d.status === 'withdrawn' || d.status === 'rejected') fail(409, '접수를 취소했거나 반려된 공문입니다.');
  const allowed = `EXISTS(SELECT 1 FROM documents d WHERE d.org_id=? AND d.id=? AND d.status IN ('pending','approved') AND (${keeper}${handles ? ' OR EXISTS(SELECT 1 FROM received_letters l WHERE l.org_id=d.org_id AND l.doc_id=d.id AND l.handler_id=?)' : ''}))`;
  const allow = [org, id, user.id, user.id, user.id, ...(handles ? [user.id] : [])];
  const stale = '다른 직원이 먼저 바꿨습니다. 새로고침해 주세요.';
  let write;
  if (b.action === 'letter_sent') {
    if (d.status !== 'approved') fail(409, '결재가 끝난 공문만 보낸 기록을 남길 수 있습니다.');
    const sentOn = day(b.sentOn, '보낸 날', today), receiver = required(b.receiver, 200, '받는 곳'), method = way(b.method), note = optional(b.note, 200, '메모');
    write = [q(`INSERT INTO sent_letters(org_id,doc_id,sent_on,receiver,method,note,actor_id,created_at) SELECT ?,?,?,?,?,?,?,? WHERE ${allowed}
      ON CONFLICT(org_id,doc_id) DO UPDATE SET sent_on=excluded.sent_on,receiver=excluded.receiver,method=excluded.method,note=excluded.note,actor_id=excluded.actor_id,created_at=excluded.created_at`,
    org, id, sentOn, receiver, method, note, user.id, time, ...allow), log(id, d.sent_on ? '공문 발송 기록 고침' : '공문 발송 기록', [sentOn, method, receiver].join(' · ').slice(0, 300))];
  } else if (b.action === 'letter_assign') {
    if (d.done_at) fail(409, '처리를 마친 공문입니다. 다시 열고 담당자를 바꿔 주세요.');
    const handlerId = required(b.handlerId, 160, '담당자'), dueOn = b.dueOn ? day(b.dueOn, '처리 기한') : '';
    const handler = await one("SELECT name FROM members WHERE org_id=? AND user_id=? AND role<>'retired'", org, handlerId);
    if (!handler) fail(400, '담당자를 확인해 주세요.');
    write = [q(`UPDATE received_letters SET handler_id=?,due_on=? WHERE org_id=? AND doc_id=? AND handler_id=? AND done_at IS NULL AND ${allowed}`, handlerId, dueOn, org, id, d.handler_id, ...allow),
      log(id, '공문 담당 변경', handler.name + (dueOn ? ' · ' + dueOn + '까지' : '')),
      ...(handlerId === d.author_id || handlerId === d.handler_id ? [] : [q(`INSERT INTO document_shares(org_id,doc_id,user_id,kind,added_by,created_at,read_at)
        SELECT ?,?,?,'cc',?,?,NULL WHERE EXISTS(SELECT 1 FROM received_letters WHERE org_id=? AND doc_id=? AND handler_id=?)
        ON CONFLICT(org_id,doc_id,user_id) DO UPDATE SET read_at=NULL,created_at=excluded.created_at`, org, id, handlerId, user.id, time, org, id, handlerId)])];
  } else if (b.action === 'letter_done') {
    if (typeof b.done !== 'boolean') fail(400, '처리 상태를 확인해 주세요.');
    const note = b.done ? optional(b.note, 200, '처리 결과') : '';
    write = [q(`UPDATE received_letters SET done_at=?,done_by=?,done_note=? WHERE org_id=? AND doc_id=? AND done_at IS ${b.done ? '' : 'NOT '}NULL AND ${allowed}`,
      b.done ? time : null, b.done ? user.id : null, note, org, id, ...allow), log(id, b.done ? '공문 처리 완료' : '공문 다시 열기', note)];
  } else {
    // 잘못 접수한 공문. 번호는 그대로 남고 대장에는 취소로 보인다. 결재 중이면 회수하거나 반려한다.
    if (d.status !== 'approved') fail(409, '결재 중인 공문입니다. 올린 직원이 회수하거나 결재할 직원이 반려해 주세요.');
    const reason = required(b.reason, 200, '취소 사유');
    write = [q(`UPDATE documents SET status='withdrawn',version=version+1,updated_at=? WHERE org_id=? AND id=? AND status='approved' AND version=? AND ${allowed}`, time, org, id, d.version, ...allow), log(id, '공문 접수 취소', reason)];
  }
  const [saved] = await db.batch(write);
  if (!saved.meta.changes) fail(409, stale);
  return result({ ok: true });
}

// 홈의 할 일: 내가 맡아 아직 처리하지 않은 공문(담당자가 퇴직했으면 올린 직원과 대장 담당자, 관리자에게 나온다)과, 결재가 끝난 지 두 주 안인데 보낸 기록이 없는 내 공문.
export async function letterData({ all, org, user, now }) {
  const since = new Date(Date.parse(now()) - 14 * 86400000).toISOString();
  return { letters: {
    todo: await all(`SELECT d.id,d.title,l.sender,l.due_on,l.handler_id<>? AS lost FROM received_letters l JOIN documents d ON d.org_id=l.org_id AND d.id=l.doc_id
      WHERE l.org_id=? AND l.done_at IS NULL AND d.status IN ('pending','approved') AND (l.handler_id=?
        OR ${keeper} AND EXISTS(SELECT 1 FROM members h WHERE h.org_id=l.org_id AND h.user_id=l.handler_id AND h.role='retired'))
      ORDER BY l.due_on='',l.due_on,l.received_on LIMIT 50`, user.id, org, user.id, user.id, user.id, user.id),
    unsent: await all(`SELECT d.id,d.title FROM documents d WHERE d.org_id=? AND d.author_id=? AND d.kind='공문' AND d.status='approved' AND d.updated_at>?
      AND NOT EXISTS(SELECT 1 FROM sent_letters s WHERE s.org_id=d.org_id AND s.doc_id=d.id) ORDER BY d.updated_at LIMIT 20`, org, user.id, since),
  } };
}
