CREATE TABLE `org_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`body` text NOT NULL,
	`logo` text,
	`seal` text,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `member_titles` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	PRIMARY KEY(`org_id`, `user_id`),
	FOREIGN KEY (`org_id`,`user_id`) REFERENCES `members`(`org_id`,`user_id`) ON UPDATE no action ON DELETE no action
);
