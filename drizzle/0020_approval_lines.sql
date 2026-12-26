-- 직원이 저장해 두고 쓰는 결재선.
CREATE TABLE `approval_lines` (
  `id` text PRIMARY KEY NOT NULL, `org_id` text NOT NULL, `user_id` text NOT NULL, `name` text NOT NULL,
  `approvers` text NOT NULL, `cooperators` text NOT NULL, `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `approval_lines_name` ON `approval_lines` (`org_id`,`user_id`,`name`);
--> statement-breakpoint
-- 결재선에서 승인이 아니라 협조로 확인하는 사람. 순서는 documents.approvers를 따른다.
CREATE TABLE `document_cooperators` (
  `org_id` text NOT NULL, `doc_id` text NOT NULL, `user_id` text NOT NULL,
  PRIMARY KEY(`org_id`,`doc_id`,`user_id`)
);
