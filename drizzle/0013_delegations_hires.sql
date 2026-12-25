CREATE TABLE `approval_delegations` (
  `id` text PRIMARY KEY NOT NULL, `org_id` text NOT NULL, `from_user` text NOT NULL, `to_user` text NOT NULL,
  `start_date` text NOT NULL, `end_date` text NOT NULL, `reason` text NOT NULL,
  `created_by` text NOT NULL, `created_at` text NOT NULL, `cancelled_at` text
);
--> statement-breakpoint
CREATE INDEX `approval_delegations_to` ON `approval_delegations` (`org_id`,`to_user`);
--> statement-breakpoint
CREATE TABLE `member_hires` (
  `org_id` text NOT NULL, `user_id` text NOT NULL, `hire_date` text NOT NULL,
  PRIMARY KEY(`org_id`,`user_id`)
);
