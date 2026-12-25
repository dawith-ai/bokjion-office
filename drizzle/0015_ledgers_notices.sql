CREATE TABLE `ledger_openings` (
  `org_id` text NOT NULL, `year` integer NOT NULL, `fund` text NOT NULL, `amount` integer NOT NULL,
  PRIMARY KEY(`org_id`,`year`,`fund`)
);
--> statement-breakpoint
CREATE TABLE `income_budgets` (
  `org_id` text NOT NULL, `year` integer NOT NULL, `fund` text NOT NULL, `account` text NOT NULL, `amount` integer NOT NULL,
  PRIMARY KEY(`org_id`,`year`,`fund`,`account`)
);
--> statement-breakpoint
CREATE TABLE `member_stamps` (
  `org_id` text NOT NULL, `user_id` text NOT NULL, `created_at` text NOT NULL, `image` text NOT NULL,
  PRIMARY KEY(`org_id`,`user_id`,`created_at`)
);
--> statement-breakpoint
CREATE TABLE `leave_notices` (
  `id` text PRIMARY KEY NOT NULL, `org_id` text NOT NULL, `user_id` text NOT NULL, `year` integer NOT NULL, `round` integer NOT NULL,
  `unused_minutes` integer NOT NULL, `period_end` text NOT NULL, `dates` text NOT NULL,
  `sent_by` text NOT NULL, `sent_at` text NOT NULL, `read_at` text, `reply` text, `replied_at` text
);
--> statement-breakpoint
CREATE INDEX `leave_notices_member` ON `leave_notices` (`org_id`,`user_id`);
--> statement-breakpoint
CREATE TABLE `calendar_events` (
  `id` text PRIMARY KEY NOT NULL, `org_id` text NOT NULL, `title` text NOT NULL, `start_date` text NOT NULL, `end_date` text NOT NULL,
  `start_time` text NOT NULL, `end_time` text NOT NULL, `place` text NOT NULL,
  `created_by` text NOT NULL, `version` integer NOT NULL, `created_at` text NOT NULL, `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `calendar_events_date` ON `calendar_events` (`org_id`,`start_date`);
