CREATE TABLE `document_shares` (
	`org_id` text NOT NULL,
	`doc_id` text NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`added_by` text NOT NULL,
	`created_at` text NOT NULL,
	`read_at` text,
	PRIMARY KEY(`org_id`,`doc_id`,`user_id`),
	FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "share_kind" CHECK("document_shares"."kind" IN ('cc','view'))
);
--> statement-breakpoint
CREATE INDEX `document_shares_user` ON `document_shares` (`org_id`,`user_id`,`read_at`);
--> statement-breakpoint
CREATE TABLE `document_attachment_chunks` (
	`attachment_id` text NOT NULL,
	`org_id` text NOT NULL,
	`seq` integer NOT NULL,
	`content` text NOT NULL,
	PRIMARY KEY(`attachment_id`,`seq`)
);
--> statement-breakpoint
CREATE TRIGGER document_attachment_chunks_cleanup
AFTER DELETE ON document_attachments
BEGIN
  DELETE FROM document_attachment_chunks WHERE attachment_id=OLD.id AND org_id=OLD.org_id;
END;
