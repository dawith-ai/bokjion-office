import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { documents, expenses, projects } from './schema';

export const resolutions = sqliteTable('resolutions', {
  docId: text('doc_id').primaryKey().references(() => documents.id),
  orgId: text('org_id').notNull(),
  projectId: text('project_id').notNull().references(() => projects.id),
  expenseId: text('expense_id').references(() => expenses.id),
  receiptRef: text('receipt_ref'),
  plannedDate: text('planned_date').notNull(),
  party: text('party').notNull(),
  account: text('account').notNull(),
  fund: text('fund').notNull(),
  amount: integer('amount').notNull(),
}, t => [
  index('resolution_expense').on(t.orgId, t.expenseId),
  index('resolution_receipt').on(t.orgId, t.receiptRef),
  check('resolution_source', sql`(${t.expenseId} IS NULL) <> (${t.receiptRef} IS NULL)`),
  check('resolution_amount', sql`${t.amount} BETWEEN 1 AND 1000000000000`),
]);

// One posting pair shares an amount. Its presence also records settlement.
export const journal = sqliteTable('journal', {
  docId: text('doc_id').primaryKey().references(() => resolutions.docId),
  orgId: text('org_id').notNull(),
  expenseId: text('expense_id').references(() => expenses.id),
  receiptRef: text('receipt_ref'),
  entryDate: text('entry_date').notNull(),
  debit: text('debit').notNull(),
  credit: text('credit').notNull(),
  amount: integer('amount').notNull(),
  actorId: text('actor_id').notNull(),
  createdAt: text('created_at').notNull(),
}, t => [
  uniqueIndex('journal_expense').on(t.orgId, t.expenseId),
  uniqueIndex('journal_receipt').on(t.orgId, t.receiptRef),
  index('journal_date').on(t.orgId, t.entryDate),
  check('journal_accounts', sql`${t.debit} <> ${t.credit}`),
  check('journal_source', sql`(${t.expenseId} IS NULL) <> (${t.receiptRef} IS NULL)`),
  check('journal_amount', sql`${t.amount} BETWEEN 1 AND 1000000000000`),
]);
