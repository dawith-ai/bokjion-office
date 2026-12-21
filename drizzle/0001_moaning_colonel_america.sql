CREATE TABLE `attendance` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`work_date` text NOT NULL,
	`check_in` text NOT NULL,
	`check_out` text,
	PRIMARY KEY(`org_id`, `user_id`, `work_date`)
);
--> statement-breakpoint
CREATE TABLE `budget_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`line_id` text NOT NULL,
	`delta` integer NOT NULL,
	`reason` text NOT NULL,
	`actor_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`line_id`) REFERENCES `budget_lines`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `budget_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`account` text NOT NULL,
	`fund` text NOT NULL,
	`original` integer NOT NULL,
	`current` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_dimensions` ON `budget_lines` (`org_id`,`project_id`,`account`,`fund`);--> statement-breakpoint
CREATE TABLE `expenses` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`line_id` text NOT NULL,
	`doc_id` text NOT NULL,
	`amount` integer NOT NULL,
	`expense_date` text NOT NULL,
	`paid_at` text,
	`paid_by` text,
	FOREIGN KEY (`line_id`) REFERENCES `budget_lines`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `expense_doc` ON `expenses` (`org_id`,`doc_id`);--> statement-breakpoint
CREATE INDEX `expense_line` ON `expenses` (`org_id`,`line_id`);--> statement-breakpoint
CREATE TABLE `hr_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`doc_id` text NOT NULL,
	`type` text NOT NULL,
	`work_date` text NOT NULL,
	`start` text NOT NULL,
	`end` text NOT NULL,
	`break_minutes` integer NOT NULL,
	`minutes` integer NOT NULL,
	`parent_id` text,
	FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_doc` ON `hr_requests` (`org_id`,`doc_id`);--> statement-breakpoint
CREATE INDEX `hr_user_date` ON `hr_requests` (`org_id`,`user_id`,`work_date`);--> statement-breakpoint
CREATE TABLE `metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL,
	`plan` text NOT NULL,
	`actual` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `metric_name` ON `metrics` (`org_id`,`project_id`,`name`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`year` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`owner_id` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_code_year` ON `projects` (`org_id`,`year`,`code`);