import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import assert from 'node:assert/strict';
import { backupAction, registerBackupTable } from '../lib/backup.mjs';
import '../lib/audit-chain.mjs';
import '../lib/metric-links.mjs';
import { processOffice } from '../lib/office.mjs';

const sqlite = new DatabaseSync(':memory:');
for (const file of readdirSync(new URL('../drizzle/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) {
  sqlite.exec(readFileSync(new URL('../drizzle/' + file, import.meta.url), 'utf8'));
}
const time = '2026-01-02T03:04:05.000Z';
sqlite.exec(`
  INSERT INTO organizations VALUES ('org','테스트 기관','${time}'), ('other','다른 기관','${time}');
  INSERT INTO members VALUES ('org','admin','admin@test.com','관리자','admin'), ('other','other','other@test.com','다른 관리자','admin');
  INSERT INTO documents VALUES ('doc','org','admin','기안','일반 기안','본문','pending','["manager"]',0,1,'${time}','${time}');
  INSERT INTO document_drafts VALUES ('draft','org','admin','임시저장','일반 기안','개인 임시 본문','[]',1,'${time}','${time}');
  INSERT INTO document_attachments VALUES ('attachment','org','doc','공개첨부.txt',1,'text/plain','YQ==','${time}');
  INSERT INTO document_attachments VALUES ('personal_attachment','org','draft','비공개첨부.txt',1,'text/plain','Yg==','${time}');
  INSERT INTO document_shares VALUES ('org','doc','admin','cc','admin','${time}',NULL);
  INSERT INTO audit VALUES ('audit','org','admin',NULL,'기관 생성','','${time}');
  INSERT INTO invitations VALUES ('org','staff@test.com','staff','${time}');
  INSERT INTO projects VALUES ('project','org',2026,'S01','세부사업','admin');
  INSERT INTO budget_lines VALUES ('line','org','project','사업비','보조금',1000,1200,2);
  INSERT INTO budget_changes VALUES ('change','org','line',200,'추경','admin','${time}');
  INSERT INTO expenses VALUES ('expense','org','line','doc',100,'2026-01-03',NULL,NULL);
  INSERT INTO metrics VALUES ('metric','org','project','급식','회','[1,1,1,1,1,1,1,1,1,1,1,1]','[0,0,0,0,0,0,0,0,0,0,0,0]',1);
  INSERT INTO hr_requests VALUES ('hr','org','admin','doc','leave','2026-01-10','09:00','18:00',60,480,NULL);
  INSERT INTO attendance VALUES ('org','admin','2026-01-02','${time}',NULL);
  INSERT INTO resolutions VALUES ('doc','org','project','expense',NULL,'2026-01-03','거래처','사업비','보조금',100);
  INSERT INTO journal VALUES ('doc','org','expense',NULL,'2026-01-03','사업비','예금',100,'admin','${time}');
  INSERT INTO leave_allocations VALUES ('org','admin',2026,480,1);
  INSERT INTO attendance_corrections VALUES ('doc','org','admin','2026-01-02',NULL,NULL,'${time}','2026-01-02T06:04:05.000Z',NULL,NULL);
  INSERT INTO overtime_modes VALUES ('org','admin','2026-01','pay',1);
  INSERT INTO departments VALUES ('org','dept','복지팀',1), ('other','dept','다른 부서',1);
  INSERT INTO member_departments VALUES ('org','admin','dept');
  INSERT INTO invitation_departments VALUES ('org','staff@test.com','dept');
  INSERT INTO approval_templates VALUES ('org','form','결재서','일반 기안','제목','본문','["manager"]',1);
  INSERT INTO metric_reviews VALUES ('review','org','metric','doc',1,'[]','[]','${time}');
`);
const scopedTables = sqlite.prepare(
  "SELECT name FROM sqlite_schema t WHERE type='table' AND t.name NOT IN ('document_drafts','document_attachments','document_attachment_chunks') AND EXISTS(SELECT 1 FROM pragma_table_info(t.name) WHERE name='org_id')",
).all().map(({ name }) => name).sort();
const scopedColumns = Object.fromEntries(scopedTables.map(name => [name, sqlite.prepare('SELECT name FROM pragma_table_info(?)').all(name).map(column => column.name).sort()]));
sqlite.exec("ALTER TABLE members ADD COLUMN session_token TEXT DEFAULT 'not-for-export'");
const insertAudit = sqlite.prepare('INSERT INTO audit VALUES (?,?,?,?,?,?,?)');
for (let i = 0; i < 110; i++) insertAudit.run('row-' + i, 'org', 'admin', null, 'created', '', time);

const q = (sql, ...args) => ({ sql, args, all:async()=>({results:query({sql,args})}) });
const query = ({ sql, args }) => {
  assert.match(sql, /^SELECT /);
  return sqlite.prepare(sql).all(...args);
};
const context = {
  q,
  one: (sql, ...args) => query(q(sql, ...args))[0],
  db: { batch: async statements => statements.map(statement => ({ results: query(statement) })) },
  org: 'org',
  m: { role: 'admin' },
  now: () => time,
  fail: (status, message) => { throw Object.assign(new Error(message), { status }); },
  result: Response.json,
};
assert.equal(await backupAction({ action: 'other' }, context), null);
for (const action of ['backup_export', 'backup_preview','backup_attachment_page']) {
  for (const role of ['staff', 'finance', 'manager']) {
    await assert.rejects(backupAction({ action }, { ...context, m: { role } }), { status: 403 });
  }
}
const backup = await (await backupAction({ action: 'backup_export' }, context)).json();
assert.equal(backup.formatVersion, 1);
const originals=await (await backupAction({action:'backup_attachment_page'},context)).json();
assert.equal(originals.files.length,1);assert.equal(originals.files[0].content,'YQ==');
assert.equal(originals.hasMore,false);
assert.equal((await (await backupAction({action:'backup_attachment_page',cursor:originals.nextCursor},context)).json()).files.length,0);
assert.equal(backup.attachmentContentsIncluded, false);
assert.deepEqual(backup.attachmentManifest, [{id:'attachment',doc_id:'doc',filename:'공개첨부.txt',size:1,mime:'text/plain',created_at:time}]);
assert.doesNotMatch(JSON.stringify(backup), /YQ==|Yg==|비공개첨부/);
assert.equal(backup.organization.id, 'org');
const expectedCounts = { members: 1, invitations: 1, invitation_departments: 1, documents: 1, document_registrations: 1, audit: 111, projects: 1, budget_lines: 1, budget_changes: 1, expenses: 1, metrics: 1, hr_requests: 1, attendance: 1, resolutions: 1, journal: 1, leave_allocations: 1,
  attendance_corrections: 1, overtime_modes: 1, hr_month_closures: 0, departments: 1, member_departments: 1, approval_templates: 1, metric_reviews: 1, document_shares: 1, audit_chain: 0, document_metric_links: 0, org_settings: 0, member_titles: 0, onboarding_marks: 0, approval_delegations: 0, member_hires: 0, ledger_openings: 0, income_budgets: 0, member_stamps: 0, leave_notices: 0, calendar_events: 0, leave_details: 0, leave_cancellations: 0, received_letters: 0, sent_letters: 0, announcements: 0, announcement_reads: 0, work_rosters: 0, bank_accounts: 0, bank_openings: 0, entry_banks: 0, bank_transfers: 0, parties: 0, account_charts: 0, account_codes: 0, fund_classes: 0, account_closures: 0, approval_lines: 0, document_cooperators: 0, pay_rates: 0, pay_profiles: 0, pay_months: 0, pay_slips: 0 };
assert.deepEqual(backup.counts, expectedCounts);
assert.deepEqual(Object.fromEntries(Object.entries(backup.tables).map(([key, rows]) => [key, rows.length])), expectedCounts);
assert.ok(Object.values(backup.tables).flat().every(row => row.org_id === 'org'));
assert.doesNotMatch(JSON.stringify(backup), /not-for-export|session_token|다른 기관|other@test.com|개인 임시 본문/);
assert.equal(backup.tables.documents[0].approvers, '["manager"]');
assert.deepEqual(backup.tables.document_registrations[0], { doc_id: 'doc', org_id: 'org', year: 2026, sequence: 1, registered_at: time, source: 'submitted' });
assert.equal(backup.tables.expenses[0].paid_at, null);
const summary = { action: 'backup_preview', format: backup.format, formatVersion: backup.formatVersion, exportedAt: backup.exportedAt, organizationId: backup.organization.id, counts: backup.counts };
const preview = await (await backupAction(summary, context)).json();
assert.deepEqual(preview.counts, backup.counts);
assert.equal(preview.organization.id, 'org');
assert.deepEqual(Object.keys(preview.schema.tables).sort(), scopedTables);
for (const name of scopedTables) assert.deepEqual(Object.keys(preview.schema.tables[name]).sort(), scopedColumns[name]);
const legacyCounts = {...backup.counts};
delete legacyCounts.document_registrations;
delete legacyCounts.invitation_departments;
for (const name of ['document_shares','audit_chain','document_metric_links','org_settings','member_titles','onboarding_marks','approval_delegations','member_hires','work_rosters','ledger_openings','income_budgets','member_stamps','leave_notices','calendar_events','leave_details','leave_cancellations','received_letters','sent_letters','announcements','announcement_reads','bank_accounts','bank_openings','entry_banks','bank_transfers','parties','account_charts','account_codes','fund_classes','account_closures','approval_lines','document_cooperators','pay_rates','pay_profiles','pay_months','pay_slips']) delete legacyCounts[name];
const legacyPreview = await (await backupAction({ ...summary, counts: legacyCounts }, context)).json();
assert.deepEqual(legacyPreview.counts, legacyCounts);
assert.ok(!Object.hasOwn(legacyPreview.schema.tables, 'document_registrations'));
const { audit, ...missingAudit } = backup.counts;
assert.equal(audit, 111);
for (const bad of [
  { formatVersion: 2 }, { counts: missingAudit }, { counts: { ...backup.counts, audit: -1 } },
  { counts: { ...backup.counts, audit: '111' } }, { organizationId: 'other' },
  { exportedAt: '2026-02-31T00:00:00.000Z' },
]) {
  await assert.rejects(backupAction({ ...summary, ...bad }, context), { status: 400 });
}
await assert.rejects(backupAction(summary, { ...context, one: async () => null }), { status: 404 });

// Tables registered later are exported, and optional when inspecting an older file.
sqlite.exec("CREATE TABLE late_table (org_id TEXT NOT NULL, id TEXT NOT NULL); INSERT INTO late_table VALUES ('org','x'),('other','y')");
{
  const { tables } = await (await backupAction({ action: 'backup_export' }, context)).json();
  assert.ok(!Object.hasOwn(tables, 'late_table'));
}
assert.throws(() => registerBackupTable('bad; DROP', { columns: { org_id: 'text' }, key: ['org_id'] }), /invalid/);
assert.throws(() => registerBackupTable('unscoped', { columns: { id: 'text' }, key: ['id'] }), /invalid/);

const adapter = {
  prepare(sql) {
    return { bind(...args) {
      const statement = q(sql, ...args);
      return { statement, first: async () => query(statement)[0], all: async () => ({ results: query(statement) }) };
    } };
  },
  batch: statements => context.db.batch(statements.map(({ statement }) => statement)),
};
const request = (body, origin = 'https://test.local') => new Request('https://test.local/api/office?org=org', {
  method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const admin = { id: 'admin', email: 'admin@test.com', name: '관리자' };
const exportedResponse = await processOffice(request({ action: 'backup_export' }), adapter, admin);
assert.equal(exportedResponse.status, 200);
assert.equal(exportedResponse.headers.get('cache-control'), 'no-store');
assert.deepEqual((await exportedResponse.json()).counts, expectedCounts);
assert.equal((await processOffice(request(summary), adapter, admin)).status, 200);
assert.equal((await processOffice(request({ action: 'backup_export' }, 'https://external.test'), adapter, admin)).status, 403);
assert.equal((await processOffice(request({ action: 'backup_export' }), adapter, { id: 'other', email: 'other@test.com' })).status, 403);
assert.equal((await processOffice(request({ ...summary, payload: 'x'.repeat(200000) }), adapter, admin)).status, 413);

const browser = createContext({ manifest: backup, schema: preview.schema, document:{addEventListener(){}},TextEncoder,atob,originals });
runInContext(readFileSync(new URL('../public/office/backup.js', import.meta.url), 'utf8'), browser);
runInContext('backupInspectRows(manifest, schema)', browser);
const zip=Buffer.from(runInContext('archiveZip(originals)',browser));
assert.equal(zip.readUInt32LE(0),0x04034b50);assert.equal(zip.readUInt32LE(14),0xe8b7be43);assert.equal(zip.readUInt32LE(18),1);assert.equal(zip[30+zip.readUInt16LE(26)],97);
assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);assert.equal(zip.readUInt16LE(zip.length-12),2);
for (const code of [
  'manifest.tables.documents[0].org_id = "other"',
  'manifest.tables.expenses[0].amount = "100"',
  'manifest.tables.members[0].token = "unexpected"',
]) {
  browser.manifest = structuredClone(backup);
  runInContext(code, browser);
  assert.throws(() => runInContext('backupInspectRows(manifest, schema)', browser), /번째 행/);
}
const largeBackup = structuredClone(backup);
largeBackup.tables.audit.forEach(row => { row.detail = '업무 기록'.repeat(100); });
const contents = JSON.stringify(largeBackup);
assert.ok(contents.length > 50000);
const output = { textContent: '', innerHTML: '' };
const fileInput = { disabled: false, files: [{ text: async () => contents }] };
const button = { disabled: false };
browser.form = {
  querySelector: selector => selector === 'button' ? button : output,
  elements: { backupFile: fileInput },
  isConnected: true,
};
browser.org = 'org';
browser.say = () => {};
browser.esc = String;
browser.date = String;
browser.table = () => '<table></table>';
browser.api = async sent => {
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), summary);
  return preview;
};
await runInContext('backupRun("backup_preview", form)', browser);
assert.match(output.innerHTML, /파일 구조와 기관 ID가 일치합니다/);
assert.equal(fileInput.disabled, false);
assert.equal(button.disabled, false);
console.log('PASS: backup permissions, tenant isolation, complete table snapshot, credential exclusion, read-only preview, row validation');

// Last, because registration is global to the module.
registerBackupTable('late_table', { columns: { org_id: 'text', id: 'text' }, key: ['id'] });
const extended = await (await backupAction({ action: 'backup_export' }, context)).json();
assert.deepEqual(extended.tables.late_table, [{ org_id: 'org', id: 'x' }]);
assert.equal((await backupAction(summary, context)).status, 200);
const lateSummary = await (await backupAction({ ...summary, counts: extended.counts }, context)).json();
assert.ok(Object.hasOwn(lateSummary.schema.tables, 'late_table'));

// Chunked originals are reassembled, and one response stops before 4MB of raw data.
sqlite.exec("DELETE FROM document_attachments");
const mb = 1024 * 1024, addFile = (id, size, doc = 'doc') => {
  const bytes = Buffer.alloc(size, id);
  sqlite.prepare('INSERT INTO document_attachments VALUES (?,?,?,?,?,?,?,?)').run(id, 'org', doc, id + '.txt', size, 'text/plain', '', time);
  for (let at = 0, seq = 0; at < size; at += 512 * 1024, seq++) sqlite.prepare('INSERT INTO document_attachment_chunks VALUES (?,?,?,?)').run(id, 'org', seq, bytes.subarray(at, at + 512 * 1024).toString('base64'));
  return bytes;
};
const sources = { a: addFile('a', 5 * mb), b: addFile('b', 2 * mb), c: addFile('c', 2 * mb), d: addFile('d', 1), e: addFile('e', 3) };
addFile('f', 10, 'draft');
const pages = [];
for (let cursor = '', more = true; more;) {
  const page = await (await backupAction({ action: 'backup_attachment_page', cursor }, context)).json();
  for (const file of page.files) assert.ok(Buffer.from(file.content, 'base64').equals(sources[file.id]), file.id);
  pages.push(page.files.map(file => file.id).join(''));
  cursor = page.nextCursor; more = page.hasMore;
}
assert.deepEqual(pages, ['a', 'bc', 'de']);
console.log('PASS: registered tables, chunk reassembly and 4MB archive pages');
