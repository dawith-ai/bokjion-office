CREATE TABLE `document_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`doc_id` text NOT NULL,
	`filename` text NOT NULL,
	`size` integer NOT NULL,
	`mime` text NOT NULL,
	`content` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `document_attachments_doc` ON `document_attachments` (`org_id`,`doc_id`);
--> statement-breakpoint
CREATE TRIGGER `document_attachments_cleanup_draft`
AFTER DELETE ON `document_drafts`
WHEN NOT EXISTS(SELECT 1 FROM `documents` WHERE id=OLD.id AND org_id=OLD.org_id)
BEGIN
  DELETE FROM `document_attachments` WHERE doc_id=OLD.id AND org_id=OLD.org_id;
END;
