import { sqliteTable, text, integer, primaryKey, uniqueIndex, index, check, foreignKey } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { documents, members, organizations } from "./schema";

// Triggers from drizzle/0008, 0009 and 0010 (append-only audit, attachment chunk cleanup,
// applied metric-link lock) live only in the .sql migrations; drizzle cannot declare them.
export const documentShares = sqliteTable("document_shares", {
  orgId: text("org_id").notNull(),
  docId: text("doc_id").notNull().references(() => documents.id),
  userId: text("user_id").notNull(),
  kind: text("kind", { enum: ["cc", "view"] }).notNull(),
  addedBy: text("added_by").notNull(),
  createdAt: text("created_at").notNull(),
  readAt: text("read_at"),
}, t => [
  primaryKey({ columns: [t.orgId, t.docId, t.userId] }),
  index("document_shares_user").on(t.orgId, t.userId, t.readAt),
  check("share_kind", sql`${t.kind} IN ('cc','view')`),
]);

export const documentAttachmentChunks = sqliteTable("document_attachment_chunks", {
  attachmentId: text("attachment_id").notNull(),
  orgId: text("org_id").notNull(),
  seq: integer("seq").notNull(),
  content: text("content").notNull(),
}, t => [primaryKey({ columns: [t.attachmentId, t.seq] })]);

export const auditChain = sqliteTable("audit_chain", {
  orgId: text("org_id").notNull().references(() => organizations.id),
  seq: integer("seq").notNull(),
  auditId: text("audit_id").notNull(),
  prevHash: text("prev_hash").notNull(),
  hash: text("hash").notNull(),
  sealedAt: text("sealed_at").notNull(),
}, t => [
  primaryKey({ columns: [t.orgId, t.seq] }),
  uniqueIndex("audit_chain_audit").on(t.orgId, t.auditId),
]);

export const documentMetricLinks = sqliteTable("document_metric_links", {
  orgId: text("org_id").notNull(),
  docId: text("doc_id").notNull(),
  metricId: text("metric_id").notNull(),
  month: integer("month").notNull(),
  value: integer("value").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  appliedAt: text("applied_at"),
  appliedBy: text("applied_by"),
}, t => [
  primaryKey({ columns: [t.orgId, t.docId, t.metricId, t.month] }),
  index("document_metric_links_metric").on(t.orgId, t.metricId),
  check("link_month", sql`${t.month} BETWEEN 1 AND 12`),
  check("link_value", sql`${t.value} BETWEEN 1 AND 1000000000`),
]);

export const orgSettings = sqliteTable("org_settings", {
  orgId: text("org_id").primaryKey().references(() => organizations.id),
  body: text("body").notNull(),
  logo: text("logo"),
  seal: text("seal"),
  version: integer("version").notNull().default(1),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const memberTitles = sqliteTable("member_titles", {
  orgId: text("org_id").notNull(),
  userId: text("user_id").notNull(),
  title: text("title").notNull(),
}, t => [
  primaryKey({ columns: [t.orgId, t.userId] }),
  foreignKey({ columns: [t.orgId, t.userId], foreignColumns: [members.orgId, members.userId] }),
]);

export const onboardingMarks = sqliteTable("onboarding_marks", {
  orgId: text("org_id").notNull(),
  userId: text("user_id").notNull(),
  item: text("item").notNull(),
  doneAt: text("done_at").notNull(),
}, t => [primaryKey({ columns: [t.orgId, t.userId, t.item] })]);

export const approvalDelegations = sqliteTable("approval_delegations", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  fromUser: text("from_user").notNull(),
  toUser: text("to_user").notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  reason: text("reason").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  cancelledAt: text("cancelled_at"),
}, t => [index("approval_delegations_to").on(t.orgId, t.toUser)]);

export const memberHires = sqliteTable("member_hires", {
  orgId: text("org_id").notNull(),
  userId: text("user_id").notNull(),
  hireDate: text("hire_date").notNull(),
}, t => [primaryKey({ columns: [t.orgId, t.userId] })]);

export const workRosters = sqliteTable("work_rosters", {
  orgId: text("org_id").notNull(),
  userId: text("user_id").notNull(),
  workDate: text("work_date").notNull(),
  shiftId: text("shift_id").notNull(),
}, t => [primaryKey({ columns: [t.orgId, t.userId, t.workDate] }), index("work_rosters_date").on(t.orgId, t.workDate)]);

export const ledgerOpenings = sqliteTable("ledger_openings", {
  orgId: text("org_id").notNull(),
  year: integer("year").notNull(),
  fund: text("fund").notNull(),
  amount: integer("amount").notNull(),
}, t => [primaryKey({ columns: [t.orgId, t.year, t.fund] })]);

export const incomeBudgets = sqliteTable("income_budgets", {
  orgId: text("org_id").notNull(),
  year: integer("year").notNull(),
  fund: text("fund").notNull(),
  account: text("account").notNull(),
  amount: integer("amount").notNull(),
}, t => [primaryKey({ columns: [t.orgId, t.year, t.fund, t.account] })]);

export const memberStamps = sqliteTable("member_stamps", {
  orgId: text("org_id").notNull(),
  userId: text("user_id").notNull(),
  createdAt: text("created_at").notNull(),
  image: text("image").notNull(),
}, t => [primaryKey({ columns: [t.orgId, t.userId, t.createdAt] })]);

export const leaveNotices = sqliteTable("leave_notices", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  userId: text("user_id").notNull(),
  year: integer("year").notNull(),
  round: integer("round").notNull(),
  unusedMinutes: integer("unused_minutes").notNull(),
  periodEnd: text("period_end").notNull(),
  dates: text("dates").notNull(),
  sentBy: text("sent_by").notNull(),
  sentAt: text("sent_at").notNull(),
  readAt: text("read_at"),
  reply: text("reply"),
  repliedAt: text("replied_at"),
}, t => [index("leave_notices_member").on(t.orgId, t.userId)]);

export const calendarEvents = sqliteTable("calendar_events", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  title: text("title").notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  place: text("place").notNull(),
  createdBy: text("created_by").notNull(),
  version: integer("version").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, t => [index("calendar_events_date").on(t.orgId, t.startDate)]);
