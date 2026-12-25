CREATE TABLE `work_rosters` (
  `org_id` text NOT NULL, `user_id` text NOT NULL, `work_date` text NOT NULL, `shift_id` text NOT NULL,
  PRIMARY KEY(`org_id`,`user_id`,`work_date`)
);
--> statement-breakpoint
CREATE INDEX `work_rosters_date` ON `work_rosters` (`org_id`,`work_date`);
