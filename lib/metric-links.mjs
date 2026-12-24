// Links a draft document to monthly metric results. Values are added to
// metrics.actual once, after the document is approved.
import * as backup from './backup.mjs';
import { visibleDocuments } from './document-registry.mjs';

backup.registerBackupTable?.('document_metric_links', {
  columns: { org_id: 'text', doc_id: 'text', metric_id: 'text', month: 'integer', value: 'integer', created_by: 'text', created_at: 'text', applied_at: 'text?', applied_by: 'text?' },
  key: ['doc_id', 'metric_id', 'month'],
});

const maxLinks = 6;
const maxValue = 1000000000;
const actions = ['metric_link_set', 'metric_link_list', 'metric_link_apply'];
const ownDraft = 'EXISTS(SELECT 1 FROM document_drafts WHERE org_id=? AND id=? AND author_id=?)';
const inRange = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;

export async function metricLinkAction(b, ctx) {
  if (!actions.includes(b.action)) return null;
  const { q, one, all, db, org, m, user, now, fail, required, result } = ctx;
  const docId = required(b.docId, 80, '문서 번호');
  const draft = () => one('SELECT 1 FROM document_drafts WHERE org_id=? AND id=? AND author_id=?', org, docId, user.id);

  if (b.action === 'metric_link_set') {
    if (!await draft()) fail(404, '임시저장 문서를 찾을 수 없습니다.');
    if (!Array.isArray(b.links) || b.links.length > maxLinks) fail(400, '실적 연결은 6개까지입니다.');
    const seen = new Set(), links = [];
    for (const link of b.links) {
      const metricId = required(link?.metricId, 80, '성과지표');
      const { month, value } = link;
      if (!inRange(month, 12)) fail(400, '실적 월을 확인해 주세요.');
      if (!inRange(value, maxValue)) fail(400, '실적 값은 1~1,000,000,000 정수로 입력해 주세요.');
      const key = JSON.stringify([metricId, month]);
      if (seen.has(key)) fail(400, '같은 지표와 월이 두 번 연결되었습니다.');
      seen.add(key);
      if (!await one('SELECT 1 FROM metrics WHERE org_id=? AND id=?', org, metricId)) fail(404, '성과지표를 찾을 수 없습니다.');
      links.push({ metricId, month, value });
    }
    const time = now();
    const written = await db.batch([
      q(`DELETE FROM document_metric_links WHERE org_id=? AND doc_id=? AND applied_at IS NULL AND ${ownDraft}`, org, docId, org, docId, user.id),
      ...links.map(l => q(`INSERT INTO document_metric_links(org_id,doc_id,metric_id,month,value,created_by,created_at)
        SELECT ?,?,?,?,?,?,? WHERE ${ownDraft} AND EXISTS(SELECT 1 FROM metrics WHERE org_id=? AND id=?)`,
      org, docId, l.metricId, l.month, l.value, user.id, time, org, docId, user.id, org, l.metricId)),
    ]);
    if (written.slice(1).some(r => !r.meta.changes)) fail(409, '임시저장 문서가 변경되었습니다. 새로고침해 주세요.');
    return result({ ok: true, count: links.length });
  }

  if (b.action === 'metric_link_list') {
    if (!await draft() && (await visibleDocuments(ctx, { id: docId })).length !== 1) fail(404, '문서를 찾을 수 없습니다.');
    const links = await all(`SELECT l.metric_id,mt.name metric_name,mt.unit,p.id project_id,p.code project_code,p.name project_name,p.year,l.month,l.value,l.applied_at
      FROM document_metric_links l JOIN metrics mt ON mt.org_id=l.org_id AND mt.id=l.metric_id
      JOIN projects p ON p.org_id=mt.org_id AND p.id=mt.project_id
      WHERE l.org_id=? AND l.doc_id=? ORDER BY p.code,mt.name,l.month`, org, docId);
    return result({ links });
  }

  const doc = await one('SELECT author_id,approvers FROM documents WHERE org_id=? AND id=?', org, docId);
  if (!doc) fail(404, '문서를 찾을 수 없습니다.');
  if (doc.author_id !== user.id && !JSON.parse(doc.approvers).includes(user.id) && !['admin', 'manager'].includes(m.role)) {
    fail(403, '작성자, 결재자, 관리자만 실적을 반영할 수 있습니다.');
  }
  const { applied } = await applyMetricLinks(ctx, docId);
  const { n } = await one('SELECT count(*) n FROM document_metric_links WHERE org_id=? AND doc_id=? AND applied_at IS NULL', org, docId);
  return result({ ok: true, applied, remaining: n });
}

// Never throws: it runs right after the final approval, which has already been saved.
export async function applyMetricLinks({ q, all, db, org, user, now, uuid }, docId) {
  try {
    const links = await all(`SELECT l.metric_id,l.month,l.value,mt.name,p.code
      FROM document_metric_links l JOIN documents d ON d.org_id=l.org_id AND d.id=l.doc_id
      JOIN metrics mt ON mt.org_id=l.org_id AND mt.id=l.metric_id
      JOIN projects p ON p.org_id=mt.org_id AND p.id=mt.project_id
      WHERE l.org_id=? AND l.doc_id=? AND l.applied_at IS NULL AND d.status='approved'`, org, docId);
    if (!links.length) return { applied: 0 };
    const time = now();
    // CAST: node:sqlite binds JS numbers as REAL, which would build the path '$[2.0]'.
    const path = "'$['||CAST(? AS INTEGER)||']'";
    const sum = `json_extract(actual,${path})+CAST(? AS INTEGER)`;
    const done = await db.batch(links.flatMap(l => {
      const i = l.month - 1;
      return [
        q(`UPDATE metrics SET actual=json_replace(actual,${path},${sum}),version=version+1
          WHERE org_id=? AND id=? AND ${sum}<=${maxValue}
          AND EXISTS(SELECT 1 FROM document_metric_links l JOIN documents d ON d.org_id=l.org_id AND d.id=l.doc_id
            WHERE l.org_id=? AND l.doc_id=? AND l.metric_id=? AND l.month=? AND l.value=? AND l.applied_at IS NULL AND d.status='approved')`,
        i, i, l.value, org, l.metric_id, i, l.value, org, docId, l.metric_id, l.month, l.value),
        q('UPDATE document_metric_links SET applied_at=?,applied_by=? WHERE org_id=? AND doc_id=? AND metric_id=? AND month=? AND applied_at IS NULL AND changes()=1',
          time, user.id, org, docId, l.metric_id, l.month),
        q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) SELECT ?,?,?,?,'사업실적 자동 반영',?,? WHERE changes()=1",
          uuid(), org, user.id, docId, `${l.code} ${l.name} ${l.month}월 +${l.value}`, time),
      ];
    }));
    return { applied: links.filter((_, i) => done[i * 3 + 1].meta.changes).length };
  } catch (e) {
    console.error('metric link apply failed', e?.name);
    return { applied: 0 };
  }
}

export async function metricLinkData({ all, org, m, user }) {
  const waiting = await all(`SELECT l.doc_id,d.title,count(*) count
    FROM document_metric_links l JOIN documents d ON d.org_id=l.org_id AND d.id=l.doc_id
    WHERE l.org_id=? AND l.applied_at IS NULL AND d.status='approved' AND (? IN ('admin','manager') OR d.author_id=?)
    GROUP BY l.doc_id ORDER BY d.updated_at DESC,l.doc_id LIMIT 50`, org, m.role, user.id);
  return { metricLinks: { waiting } };
}
