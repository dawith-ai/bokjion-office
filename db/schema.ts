import { sqliteTable, text, integer, primaryKey, uniqueIndex, index } from "drizzle-orm/sqlite-core";
export const organizations=sqliteTable("organizations",{id:text("id").primaryKey(),name:text("name").notNull(),createdAt:text("created_at").notNull()});
export const members=sqliteTable("members",{orgId:text("org_id").notNull().references(()=>organizations.id),userId:text("user_id").notNull(),email:text("email").notNull(),name:text("name").notNull(),role:text("role").notNull()},t=>[primaryKey({columns:[t.orgId,t.userId]}),index("member_user").on(t.userId)]);
export const invitations=sqliteTable("invitations",{orgId:text("org_id").notNull().references(()=>organizations.id),email:text("email").notNull(),role:text("role").notNull(),createdAt:text("created_at").notNull()},t=>[primaryKey({columns:[t.orgId,t.email]})]);
export const documents=sqliteTable("documents",{id:text("id").primaryKey(),orgId:text("org_id").notNull().references(()=>organizations.id),authorId:text("author_id").notNull(),title:text("title").notNull(),kind:text("kind").notNull(),body:text("body").notNull(),status:text("status").notNull(),approvers:text("approvers").notNull(),step:integer("step").notNull().default(0),version:integer("version").notNull().default(1),createdAt:text("created_at").notNull(),updatedAt:text("updated_at").notNull()},t=>[index("docs_org").on(t.orgId)]);
// Immutable organization/year registration ledger. Database triggers assign numbers at submission.
export const documentRegistrations=sqliteTable("document_registrations",{
  docId:text("doc_id").primaryKey().references(()=>documents.id),
  orgId:text("org_id").notNull().references(()=>organizations.id),
  year:integer("year").notNull(),
  sequence:integer("sequence").notNull(),
  registeredAt:text("registered_at").notNull(),
  source:text("source", {enum:["submitted","legacy"]}).notNull(),
},t=>[uniqueIndex("document_registration_number").on(t.orgId,t.year,t.sequence)]);
export const documentDrafts = sqliteTable("document_drafts", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().references(() => organizations.id),
  authorId: text("author_id").notNull(),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  body: text("body").notNull(),
  approvers: text("approvers").notNull(),
  version: integer("version").notNull().default(1),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, table => [index("document_drafts_author_updated").on(table.orgId, table.authorId, table.updatedAt, table.id)]);
export const audit=sqliteTable("audit",{id:text("id").primaryKey(),orgId:text("org_id").notNull().references(()=>organizations.id),actorId:text("actor_id").notNull(),documentId:text("document_id"),action:text("action").notNull(),detail:text("detail").notNull(),createdAt:text("created_at").notNull()},t=>[index("audit_org").on(t.orgId),index("audit_document_timeline").on(t.orgId,t.documentId,t.createdAt,t.id)]);
export const projects=sqliteTable("projects",{id:text("id").primaryKey(),orgId:text("org_id").notNull().references(()=>organizations.id),year:integer("year").notNull(),code:text("code").notNull(),name:text("name").notNull(),ownerId:text("owner_id").notNull()},t=>[uniqueIndex("project_code_year").on(t.orgId,t.year,t.code)]);
export const budgetLines=sqliteTable("budget_lines",{id:text("id").primaryKey(),orgId:text("org_id").notNull(),projectId:text("project_id").notNull().references(()=>projects.id),account:text("account").notNull(),fund:text("fund").notNull(),original:integer("original").notNull(),current:integer("current").notNull(),version:integer("version").notNull().default(1)},t=>[uniqueIndex("budget_dimensions").on(t.orgId,t.projectId,t.account,t.fund)]);
export const budgetChanges=sqliteTable("budget_changes",{id:text("id").primaryKey(),orgId:text("org_id").notNull(),lineId:text("line_id").notNull().references(()=>budgetLines.id),delta:integer("delta").notNull(),reason:text("reason").notNull(),actorId:text("actor_id").notNull(),createdAt:text("created_at").notNull()});
export const expenses=sqliteTable("expenses",{id:text("id").primaryKey(),orgId:text("org_id").notNull(),lineId:text("line_id").notNull().references(()=>budgetLines.id),docId:text("doc_id").notNull().references(()=>documents.id),amount:integer("amount").notNull(),expenseDate:text("expense_date").notNull(),paidAt:text("paid_at"),paidBy:text("paid_by")},t=>[uniqueIndex("expense_doc").on(t.orgId,t.docId),index("expense_line").on(t.orgId,t.lineId)]);
export const metrics=sqliteTable("metrics",{id:text("id").primaryKey(),orgId:text("org_id").notNull(),projectId:text("project_id").notNull().references(()=>projects.id),name:text("name").notNull(),unit:text("unit").notNull(),plan:text("plan").notNull(),actual:text("actual").notNull(),version:integer("version").notNull().default(1)},t=>[uniqueIndex("metric_name").on(t.orgId,t.projectId,t.name)]);
export const hrRequests=sqliteTable("hr_requests",{id:text("id").primaryKey(),orgId:text("org_id").notNull(),userId:text("user_id").notNull(),docId:text("doc_id").notNull().references(()=>documents.id),type:text("type").notNull(),workDate:text("work_date").notNull(),start:text("start").notNull(),end:text("end").notNull(),breakMinutes:integer("break_minutes").notNull(),minutes:integer("minutes").notNull(),parentId:text("parent_id")},t=>[uniqueIndex("hr_doc").on(t.orgId,t.docId,t.workDate),index("hr_user_date").on(t.orgId,t.userId,t.workDate)]);
export const attendance=sqliteTable("attendance",{orgId:text("org_id").notNull(),userId:text("user_id").notNull(),workDate:text("work_date").notNull(),checkIn:text("check_in").notNull(),checkOut:text("check_out")},t=>[primaryKey({columns:[t.orgId,t.userId,t.workDate]})]);

export * from "./accounting-schema";
export * from "./hr-advanced-schema";
export * from "./admin-schema";
export * from "./operations-schema";
export * from "./collaboration-schema";
export const documentAttachments=sqliteTable("document_attachments",{
  id:text("id").primaryKey(),
  orgId:text("org_id").notNull().references(()=>organizations.id),
  docId:text("doc_id").notNull(),
  filename:text("filename").notNull(),
  size:integer("size").notNull(),
  mime:text("mime").notNull(),
  content:text("content").notNull(),
  createdAt:text("created_at").notNull(),
},t=>[index("document_attachments_doc").on(t.orgId,t.docId)]);
