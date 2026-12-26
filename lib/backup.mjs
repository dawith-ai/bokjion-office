import { attachmentBytes, encode } from './document-attachments.mjs';

const format = 'bokjion-office-backup';
const formatVersion = 1;

// Column types follow the v0.9 database schema. Nullable columns use ?.
const tables = {
  members: { columns: { org_id: 'text', user_id: 'text', email: 'text', name: 'text', role: 'text' }, key: ['user_id'] },
  invitation_departments: { columns: { org_id: 'text', email: 'text', department_id: 'text' }, key: ['email'] },
  invitations: { columns: { org_id: 'text', email: 'text', role: 'text', created_at: 'text' }, key: ['email'] },
  documents: { columns: { id: 'text', org_id: 'text', author_id: 'text', title: 'text', kind: 'text', body: 'text', status: 'text', approvers: 'text', step: 'integer', version: 'integer', created_at: 'text', updated_at: 'text' }, key: ['id'] },
  document_registrations: { columns: { doc_id: 'text', org_id: 'text', year: 'integer', sequence: 'integer', registered_at: 'text', source: 'text' }, key: ['year','sequence'] },
  audit: { columns: { id: 'text', org_id: 'text', actor_id: 'text', document_id: 'text?', action: 'text', detail: 'text', created_at: 'text' }, key: ['id'] },
  projects: { columns: { id: 'text', org_id: 'text', year: 'integer', code: 'text', name: 'text', owner_id: 'text' }, key: ['id'] },
  budget_lines: { columns: { id: 'text', org_id: 'text', project_id: 'text', account: 'text', fund: 'text', original: 'integer', current: 'integer', version: 'integer' }, key: ['id'] },
  budget_changes: { columns: { id: 'text', org_id: 'text', line_id: 'text', delta: 'integer', reason: 'text', actor_id: 'text', created_at: 'text' }, key: ['id'] },
  expenses: { columns: { id: 'text', org_id: 'text', line_id: 'text', doc_id: 'text', amount: 'integer', expense_date: 'text', paid_at: 'text?', paid_by: 'text?' }, key: ['id'] },
  metrics: { columns: { id: 'text', org_id: 'text', project_id: 'text', name: 'text', unit: 'text', plan: 'text', actual: 'text', version: 'integer' }, key: ['id'] },
  hr_requests: { columns: { id: 'text', org_id: 'text', user_id: 'text', doc_id: 'text', type: 'text', work_date: 'text', start: 'text', end: 'text', break_minutes: 'integer', minutes: 'integer', parent_id: 'text?' }, key: ['id'] },
  attendance: { columns: { org_id: 'text', user_id: 'text', work_date: 'text', check_in: 'text', check_out: 'text?' }, key: ['user_id', 'work_date'] },
  resolutions: { columns: { doc_id: 'text', org_id: 'text', project_id: 'text', expense_id: 'text?', receipt_ref: 'text?', planned_date: 'text', party: 'text', account: 'text', fund: 'text', amount: 'integer' }, key: ['doc_id'] },
  journal: { columns: { doc_id: 'text', org_id: 'text', expense_id: 'text?', receipt_ref: 'text?', entry_date: 'text', debit: 'text', credit: 'text', amount: 'integer', actor_id: 'text', created_at: 'text' }, key: ['doc_id'] },
  leave_allocations: { columns: { org_id: 'text', user_id: 'text', year: 'integer', minutes: 'integer', version: 'integer' }, key: ['user_id', 'year'] },
  attendance_corrections: { columns: { doc_id: 'text', org_id: 'text', user_id: 'text', work_date: 'text', old_in: 'text?', old_out: 'text?', new_in: 'text', new_out: 'text', applied_at: 'text?', applied_by: 'text?' }, key: ['doc_id'] },
  overtime_modes: { columns: { org_id: 'text', user_id: 'text', month: 'text', mode: 'text', version: 'integer' }, key: ['user_id', 'month'] },
  hr_month_closures:{ columns:{org_id:'text',month:'text',status:'text',version:'integer',actor_id:'text',changed_at:'text',reason:'text'},key:['month'] },
  departments: { columns: { org_id: 'text', id: 'text', name: 'text', version: 'integer' }, key: ['id'] },
  member_departments: { columns: { org_id: 'text', user_id: 'text', department_id: 'text' }, key: ['user_id'] },
  approval_templates: { columns: { org_id: 'text', id: 'text', name: 'text', kind: 'text', title: 'text', body: 'text', approvers: 'text', version: 'integer' }, key: ['id'] },
  metric_reviews: { columns: { id: 'text', org_id: 'text', metric_id: 'text', doc_id: 'text', version: 'integer', plan: 'text', actual: 'text', created_at: 'text' }, key: ['id'] },
};
// Tables added after v1 of the format. Older backups without them stay inspectable.
const optionalTables = new Set(['document_registrations','hr_month_closures','invitation_departments']);
// Names and columns are interpolated into SQL: only call this with literals at module load.
export function registerBackupTable(name, { columns, key }) {
  if (![name, ...Object.keys(columns), ...key].every(x => /^[a-z][a-z0-9_]*$/.test(x)) || !columns.org_id) throw Error('invalid backup table');
  tables[name] = { columns, key };
  optionalTables.add(name);
}
registerBackupTable('document_shares', {
  columns: { org_id: 'text', doc_id: 'text', user_id: 'text', kind: 'text', added_by: 'text', created_at: 'text', read_at: 'text?' },
  key: ['doc_id','user_id'],
});
registerBackupTable('approval_delegations', {
  columns: { id: 'text', org_id: 'text', from_user: 'text', to_user: 'text', start_date: 'text', end_date: 'text', reason: 'text', created_by: 'text', created_at: 'text', cancelled_at: 'text?' },
  key: ['id'],
});
registerBackupTable('work_rosters', { columns: { org_id: 'text', user_id: 'text', work_date: 'text', shift_id: 'text' }, key: ['user_id', 'work_date'] });
registerBackupTable('member_hires', { columns: { org_id: 'text', user_id: 'text', hire_date: 'text' }, key: ['user_id'] });
// One archive response holds at most this many raw bytes, but always at least one file.
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const organizationColumns = { id: 'text', name: 'text', created_at: 'text' };
const organizationQuery = 'SELECT id,name,created_at FROM organizations WHERE id=?';
const hasKeys = (record, keys) => record && typeof record === 'object' && !Array.isArray(record)
  && Object.keys(record).length === keys.length && keys.every(key => Object.hasOwn(record, key));
const isExportTime = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

export async function backupAction(b, { q, one, db, org, m, now, fail, result }) {
  if (!['backup_export','backup_preview','backup_attachment_page'].includes(b.action)) return null;
  if (m?.role !== 'admin') fail(403, '기관 관리자만 백업 기능을 사용할 수 있습니다.');

  const tableEntries = Object.entries(tables);
  if(b.action==='backup_attachment_page'){
    const cursor=b.cursor??'';
    if(typeof cursor!=='string'||cursor.length>100)fail(400,'첨부 조회 위치를 확인해 주세요.');
    // Submitted originals only. At most five files and 4MB per response to cap memory and payload.
    const rows=(await q("SELECT a.id,a.doc_id,a.filename,a.size,a.mime,a.created_at,a.content FROM document_attachments a JOIN documents d ON d.id=a.doc_id AND d.org_id=a.org_id WHERE a.org_id=? AND a.id>? ORDER BY a.id LIMIT 6",org,cursor).all()).results;
    const all=async(sql,...args)=>(await q(sql,...args).all()).results;
    const files=[];let total=0;
    for(const row of rows.slice(0,5)){
      total+=row.size;
      if(files.length&&total>MAX_PAGE_BYTES)break;
      files.push({...row,content:row.content===''?encode(await attachmentBytes({all},org,row)):row.content});
    }
    return result({format:'bokjion-submitted-attachment-archive',formatVersion:1,organizationId:org,exportedAt:now(),cursor,hasMore:rows.length>files.length,nextCursor:files.at(-1)?.id||cursor,files});
  }
  if (b.action === 'backup_preview') {
    if (b.format !== format || b.formatVersion !== formatVersion || !isExportTime(b.exportedAt)) {
      fail(400, '지원하는 백업 형식, 버전 또는 내보낸 시각을 확인해 주세요.');
    }
    if (b.organizationId !== org) fail(400, '현재 업무공간과 백업 파일의 기관이 일치하지 않습니다.');
    const previewEntries = tableEntries.filter(([name])=>!optionalTables.has(name)||b.counts&&Object.hasOwn(b.counts,name));
    if (!hasKeys(b.counts, previewEntries.map(([name]) => name)) || Object.values(b.counts).some(n => !Number.isSafeInteger(n) || n < 0)) {
      fail(400, '백업에 필요한 항목별 건수를 확인해 주세요.');
    }
    const organization = await one(organizationQuery, org);
    if (!organization) fail(404, '현재 기관을 찾을 수 없습니다.');
    return result({
      organization,
      counts: b.counts,
      schema: { organization: organizationColumns, tables: Object.fromEntries(previewEntries.map(([name, { columns }]) => [name, columns])) },
    });
  }

  const results = await db.batch([
    q(organizationQuery, org),
    ...tableEntries.map(([name, { columns, key }]) => {
      const selected = Object.keys(columns).map(column => '"' + column + '"').join(',');
      const sort = key.map(column => '"' + column + '"').join(',');
      return q('SELECT ' + selected + ' FROM ' + name + ' WHERE org_id=? ORDER BY ' + sort, org);
    }),
    q("SELECT a.id,a.doc_id,a.filename,a.size,a.mime,a.created_at FROM document_attachments a JOIN documents d ON d.id=a.doc_id AND d.org_id=a.org_id WHERE a.org_id=? ORDER BY a.doc_id,a.id", org),
  ]);
  const organization = results[0].results[0];
  if (!organization) fail(404, '현재 기관을 찾을 수 없습니다.');
  const exportedTables = Object.fromEntries(tableEntries.map(([name], i) => [name, results[i + 1].results]));
  const counts = Object.fromEntries(Object.entries(exportedTables).map(([name, rows]) => [name, rows.length]));
  return result({ format, formatVersion, exportedAt: now(), organization, counts, tables: exportedTables, attachmentManifest: results[results.length - 1].results, attachmentContentsIncluded: false });
}
// 검사에서 실제 표와 대조한다.
export { tables as backupTables };
