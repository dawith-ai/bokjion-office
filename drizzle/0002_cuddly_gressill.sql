CREATE TABLE `journal` (
	`doc_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`expense_id` text,
	`receipt_ref` text,
	`entry_date` text NOT NULL,
	`debit` text NOT NULL,
	`credit` text NOT NULL,
	`amount` integer NOT NULL,
	`actor_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`doc_id`) REFERENCES `resolutions`(`doc_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`expense_id`) REFERENCES `expenses`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "journal_accounts" CHECK("journal"."debit" <> "journal"."credit"),
	CONSTRAINT "journal_source" CHECK(("journal"."expense_id" IS NULL) <> ("journal"."receipt_ref" IS NULL)),
	CONSTRAINT "journal_amount" CHECK("journal"."amount" BETWEEN 1 AND 1000000000000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `journal_expense` ON `journal` (`org_id`,`expense_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `journal_receipt` ON `journal` (`org_id`,`receipt_ref`);--> statement-breakpoint
CREATE INDEX `journal_date` ON `journal` (`org_id`,`entry_date`);--> statement-breakpoint
CREATE TABLE `resolutions` (
	`doc_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`expense_id` text,
	`receipt_ref` text,
	`planned_date` text NOT NULL,
	`party` text NOT NULL,
	`account` text NOT NULL,
	`fund` text NOT NULL,
	`amount` integer NOT NULL,
	FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`expense_id`) REFERENCES `expenses`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "resolution_source" CHECK(("resolutions"."expense_id" IS NULL) <> ("resolutions"."receipt_ref" IS NULL)),
	CONSTRAINT "resolution_amount" CHECK("resolutions"."amount" BETWEEN 1 AND 1000000000000)
);
--> statement-breakpoint
CREATE INDEX `resolution_expense` ON `resolutions` (`org_id`,`expense_id`);--> statement-breakpoint
CREATE INDEX `resolution_receipt` ON `resolutions` (`org_id`,`receipt_ref`);--> statement-breakpoint
CREATE TABLE `attendance_corrections` (
	`doc_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`work_date` text NOT NULL,
	`old_in` text,
	`old_out` text,
	`new_in` text NOT NULL,
	`new_out` text NOT NULL,
	`applied_at` text,
	`applied_by` text,
	FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `attendance_correction_day` ON `attendance_corrections` (`org_id`,`user_id`,`work_date`);--> statement-breakpoint
CREATE TABLE `leave_allocations` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`year` integer NOT NULL,
	`minutes` integer NOT NULL,
	`version` integer NOT NULL,
	PRIMARY KEY(`org_id`, `user_id`, `year`),
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `overtime_modes` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`month` text NOT NULL,
	`mode` text NOT NULL,
	`version` integer NOT NULL,
	PRIMARY KEY(`org_id`, `user_id`, `month`),
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `approval_templates` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`approvers` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `approval_templates_org_name` ON `approval_templates` (`org_id`,`name`);--> statement-breakpoint
CREATE TABLE `departments` (
	`org_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	PRIMARY KEY(`org_id`, `id`),
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `departments_org_name` ON `departments` (`org_id`,`name`);--> statement-breakpoint
CREATE TABLE `member_departments` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`department_id` text NOT NULL,
	PRIMARY KEY(`org_id`, `user_id`),
	FOREIGN KEY (`org_id`,`user_id`) REFERENCES `members`(`org_id`,`user_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`,`department_id`) REFERENCES `departments`(`org_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `metric_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`metric_id` text NOT NULL,
	`doc_id` text NOT NULL,
	`version` integer NOT NULL,
	`plan` text NOT NULL,
	`actual` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `metric_reviews_scope` ON `metric_reviews` (`org_id`,`metric_id`,`version`);