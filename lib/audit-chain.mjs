// Hash chain over the append-only audit table. Web APIs only.
import * as backup from './backup.mjs';

backup.registerBackupTable?.('audit_chain', {
  columns: { org_id: 'text', seq: 'integer', audit_id: 'text', prev_hash: 'text', hash: 'text', sealed_at: 'text' },
  key: ['seq'],
});

const zero = '0'.repeat(64);
const verifySize = 2000, exportSize = 1000;
const columns = 'a.id,a.org_id,a.actor_id,a.document_id,a.action,a.detail,a.created_at';
const unsealedWhere = ' FROM audit a WHERE a.org_id=? AND NOT EXISTS(SELECT 1 FROM audit_chain c WHERE c.org_id=a.org_id AND c.audit_id=a.id)';

async function chainHash(prev, seq, a) {
  const text = prev + '\n' + JSON.stringify([seq, a.id, a.org_id, a.actor_id, a.document_id, a.action, a.detail, a.created_at]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
}

const headOf = async (all, org) =>
  (await all('SELECT seq,hash,sealed_at FROM audit_chain WHERE org_id=? ORDER BY seq DESC LIMIT 1', org))[0] ?? null;

const unsealedCount = async (all, org) => (await all('SELECT COUNT(*) n' + unsealedWhere, org))[0].n;

// Never throws: sealing must not fail the request that produced the record.
// A concurrent sealer is harmless, the order trigger silently ignores the loser.
export async function sealAudit({ q, all, db, org, now }, limit = 200) {
  try {
    const last = await headOf(all, org);
    const rows = await all('SELECT ' + columns + unsealedWhere + ' ORDER BY a.rowid LIMIT ?', org, limit);
    let seq = last?.seq ?? 0, prev = last?.hash ?? zero, sealed = 0;
    const time = now(), statements = [];
    for (const row of rows) {
      const hash = await chainHash(prev, ++seq, row);
      statements.push(q('INSERT INTO audit_chain(org_id,seq,audit_id,prev_hash,hash,sealed_at) VALUES(?,?,?,?,?,?)', org, seq, row.id, prev, hash, time));
      prev = hash;
    }
    for (let i = 0; i < statements.length; i += 40) {
      for (const r of await db.batch(statements.slice(i, i + 40))) sealed += r.meta.changes ? 1 : 0;
    }
    const head = await headOf(all, org);
    return { sealed, head: head && { seq: head.seq, hash: head.hash } };
  } catch {
    return { sealed: 0, head: null };
  }
}

export async function auditChainAction(b, ctx) {
  if (!['audit_verify', 'audit_page', 'audit_export'].includes(b.action)) return null;
  const { all, org, m, fail, result } = ctx;
  if (m?.role !== 'admin') fail(403, '기관 관리자만 활동 기록을 검증할 수 있습니다.');
  const whole = (value, fallback, max = Number.MAX_SAFE_INTEGER) => {
    const n = value ?? fallback;
    if (!Number.isSafeInteger(n) || n < 1 || n > max) fail(400, '조회 범위를 확인해 주세요.');
    return n;
  };

  if (b.action === 'audit_verify') {
    const fromSeq = whole(b.fromSeq, 1);
    let expected = null;
    if (b.expectedHead != null) {
      // Accepts the full hash or the leading part people copy by hand (16 characters or more).
      const hash = String(b.expectedHead.hash ?? '').replace(/\s/g, '').toLowerCase();
      if (!/^[0-9a-f]{16,64}$/.test(hash)) fail(400, '확인값을 16자 이상 입력해 주세요.');
      expected = { seq: whole(b.expectedHead.seq), hash };
    }
    const { sealed } = await sealAudit(ctx, verifySize);
    const rows = await all('SELECT c.seq,c.audit_id,c.prev_hash,c.hash,' + columns + ' FROM audit_chain c LEFT JOIN audit a ON a.id=c.audit_id AND a.org_id=c.org_id WHERE c.org_id=? AND c.seq>=? ORDER BY c.seq LIMIT ?', org, fromSeq, verifySize + 1);
    const head = await headOf(all, org), total = head?.seq ?? 0, unsealed = await unsealedCount(all, org);

    let seq = fromSeq, prev = zero, checked = 0, firstBroken = null;
    if (fromSeq > 1) {
      const before = (await all('SELECT hash FROM audit_chain WHERE org_id=? AND seq=?', org, fromSeq - 1))[0];
      if (before) prev = before.hash;
      else firstBroken = { seq: fromSeq - 1, audit_id: null, reason: 'prev' };
    }
    const page = rows.slice(0, verifySize);
    for (const row of firstBroken ? [] : page) {
      const reason = row.seq !== seq || row.prev_hash !== prev ? 'prev'
        : row.id == null ? 'missing'
        : await chainHash(prev, row.seq, row) !== row.hash ? 'hash' : null;
      if (reason) { firstBroken = { seq, audit_id: row.audit_id, reason }; break; }
      prev = row.hash; seq++; checked++;
    }

    let anchorMatch = null;
    if (expected) {
      const anchor = (await all('SELECT hash FROM audit_chain WHERE org_id=? AND seq=?', org, expected.seq))[0];
      anchorMatch = !!anchor && anchor.hash.startsWith(expected.hash);
    }
    const more = rows.length > verifySize || (unsealed > 0 && sealed > 0);
    const nextSeq = !firstBroken && more ? fromSeq + page.length : null;
    return result({ ok: !firstBroken && anchorMatch !== false, checked, total, unsealed, nextSeq, head, anchorMatch, firstBroken });
  }

  const select = 'SELECT c.seq,a.id,a.actor_id,a.document_id,a.action,a.detail,a.created_at,c.hash FROM audit_chain c JOIN audit a ON a.id=c.audit_id AND a.org_id=c.org_id WHERE c.org_id=?';

  if (b.action === 'audit_page') {
    const limit = whole(b.limit, 100, 200);
    let where = '';
    const args = [org];
    if (b.beforeSeq != null) { where += ' AND c.seq<?'; args.push(whole(b.beforeSeq)); }
    if (b.documentId != null && b.documentId !== '') {
      if (typeof b.documentId !== 'string' || b.documentId.length > 80) fail(400, '문서 번호를 확인해 주세요.');
      where += ' AND a.document_id=?'; args.push(b.documentId);
    }
    if (b.query != null && b.query !== '') {
      if (typeof b.query !== 'string' || b.query.length > 100) fail(400, '검색어는 100자까지 입력할 수 있습니다.');
      where += " AND instr(lower(a.action||' '||a.detail),lower(?))"; args.push(b.query);
    }
    await sealAudit(ctx, verifySize);
    const rows = await all(select + where + ' ORDER BY c.seq DESC LIMIT ?', ...args, limit + 1);
    return result({ rows: rows.slice(0, limit), hasMore: rows.length > limit });
  }

  const fromSeq = whole(b.fromSeq, 1);
  const { sealed } = await sealAudit(ctx, verifySize);
  const rows = await all(select + ' AND c.seq>=? ORDER BY c.seq LIMIT ?', org, fromSeq, exportSize + 1);
  const page = rows.slice(0, exportSize), head = await headOf(all, org);
  const more = rows.length > exportSize || (page.length > 0 && sealed > 0 && await unsealedCount(all, org) > 0);
  return result({ rows: page, nextSeq: more ? page.at(-1).seq + 1 : null, head });
}
