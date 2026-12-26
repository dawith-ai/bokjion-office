-- 받은 공문. 결재·첨부·문서번호는 documents(종류 '공문 접수')가 맡고 여기에는 대장에 적을 내용과 처리 상태만 둔다.
CREATE TABLE `received_letters` (
  `org_id` text NOT NULL, `doc_id` text NOT NULL, `received_on` text NOT NULL, `sender` text NOT NULL, `sender_no` text NOT NULL,
  `method` text NOT NULL, `due_on` text NOT NULL, `handler_id` text NOT NULL, `done_at` text, `done_by` text, `done_note` text NOT NULL,
  PRIMARY KEY(`org_id`,`doc_id`)
);
--> statement-breakpoint
CREATE INDEX `received_letters_handler` ON `received_letters` (`org_id`,`handler_id`);
--> statement-breakpoint
-- 보낸 공문. 결재가 끝난 공문을 언제 어떻게 보냈는지. 줄이 없으면 아직 보낸 기록이 없다.
CREATE TABLE `sent_letters` (
  `org_id` text NOT NULL, `doc_id` text NOT NULL, `sent_on` text NOT NULL, `receiver` text NOT NULL, `method` text NOT NULL,
  `note` text NOT NULL, `actor_id` text NOT NULL, `created_at` text NOT NULL,
  PRIMARY KEY(`org_id`,`doc_id`)
);
--> statement-breakpoint
-- 공지. announced_at은 읽음 확인을 새로 받기 시작한 때다.
CREATE TABLE `announcements` (
  `id` text PRIMARY KEY NOT NULL, `org_id` text NOT NULL, `title` text NOT NULL, `body` text NOT NULL, `pinned` integer NOT NULL,
  `created_by` text NOT NULL, `version` integer NOT NULL, `created_at` text NOT NULL, `updated_at` text NOT NULL, `announced_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `announcements_org` ON `announcements` (`org_id`,`announced_at`);
--> statement-breakpoint
CREATE TABLE `announcement_reads` (
  `org_id` text NOT NULL, `announcement_id` text NOT NULL, `user_id` text NOT NULL, `read_at` text NOT NULL,
  PRIMARY KEY(`org_id`,`announcement_id`,`user_id`)
);
