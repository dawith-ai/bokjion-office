CREATE TABLE `onboarding_marks` (
  `org_id` text NOT NULL, `user_id` text NOT NULL, `item` text NOT NULL, `done_at` text NOT NULL,
  PRIMARY KEY(`org_id`,`user_id`,`item`)
);
