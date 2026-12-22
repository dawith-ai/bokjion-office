import { sqliteTable, text, integer, primaryKey, index } from "drizzle-orm/sqlite-core";
import { documents, organizations } from "./schema";

export const leaveAllocations = sqliteTable("leave_allocations", {
  orgId: text("org_id").notNull().references(() => organizations.id),
  userId: text("user_id").notNull(),
  year: integer("year").notNull(),
  minutes: integer("minutes").notNull(),
  version: integer("version").notNull(),
}, t => [primaryKey({ columns: [t.orgId, t.userId, t.year] })]);

export const attendanceCorrections = sqliteTable("attendance_corrections", {
  docId: text("doc_id").primaryKey().references(() => documents.id),
  orgId: text("org_id").notNull().references(() => organizations.id),
  userId: text("user_id").notNull(),
  workDate: text("work_date").notNull(),
  oldIn: text("old_in"),
  oldOut: text("old_out"),
  newIn: text("new_in").notNull(),
  newOut: text("new_out").notNull(),
  appliedAt: text("applied_at"),
  appliedBy: text("applied_by"),
}, t => [index("attendance_correction_day").on(t.orgId, t.userId, t.workDate)]);

export const overtimeModes = sqliteTable("overtime_modes", {
  orgId: text("org_id").notNull().references(() => organizations.id),
  userId: text("user_id").notNull(),
  month: text("month").notNull(),
  mode: text("mode").notNull(),
  version: integer("version").notNull(),
}, t => [primaryKey({ columns: [t.orgId, t.userId, t.month] })]);

export const hrMonthClosures=sqliteTable("hr_month_closures",{
  orgId:text("org_id").notNull(),month:text("month").notNull(),
  status:text("status",{enum:["closed","open"]}).notNull(),version:integer("version").notNull(),
  actorId:text("actor_id").notNull(),changedAt:text("changed_at").notNull(),reason:text("reason").notNull(),
},t=>[primaryKey({columns:[t.orgId,t.month]})]);
