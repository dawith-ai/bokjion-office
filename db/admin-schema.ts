import { foreignKey, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { members, organizations } from "./schema";

export const departments = sqliteTable("departments", {
  orgId: text("org_id").notNull().references(() => organizations.id),
  id: text("id").notNull(),
  name: text("name").notNull(),
  version: integer("version").notNull().default(1),
}, t => [
  primaryKey({ columns: [t.orgId, t.id] }),
  uniqueIndex("departments_org_name").on(t.orgId, t.name),
]);

export const memberDepartments = sqliteTable("member_departments", {
  orgId: text("org_id").notNull(),
  userId: text("user_id").notNull(),
  departmentId: text("department_id").notNull(),
}, t => [
  primaryKey({ columns: [t.orgId, t.userId] }),
  foreignKey({ columns: [t.orgId, t.userId], foreignColumns: [members.orgId, members.userId] }),
  foreignKey({ columns: [t.orgId, t.departmentId], foreignColumns: [departments.orgId, departments.id] }),
]);

export const approvalTemplates = sqliteTable("approval_templates", {
  orgId: text("org_id").notNull().references(() => organizations.id),
  id: text("id").notNull(),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  approvers: text("approvers").notNull(),
  version: integer("version").notNull().default(1),
}, t => [
  primaryKey({ columns: [t.orgId, t.id] }),
  uniqueIndex("approval_templates_org_name").on(t.orgId, t.name),
]);
