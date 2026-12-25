CREATE TABLE `document_metric_links` (`org_id` text NOT NULL,`doc_id` text NOT NULL,`metric_id` text NOT NULL,
 `month` integer NOT NULL,`value` integer NOT NULL,`created_by` text NOT NULL,`created_at` text NOT NULL,
 `applied_at` text,`applied_by` text, PRIMARY KEY(`org_id`,`doc_id`,`metric_id`,`month`),
 CONSTRAINT "link_month" CHECK("document_metric_links"."month" BETWEEN 1 AND 12),
 CONSTRAINT "link_value" CHECK("document_metric_links"."value" BETWEEN 1 AND 1000000000));
--> statement-breakpoint
CREATE INDEX `document_metric_links_metric` ON `document_metric_links` (`org_id`,`metric_id`);
--> statement-breakpoint
CREATE TRIGGER document_metric_links_cleanup_draft AFTER DELETE ON document_drafts
WHEN NOT EXISTS(SELECT 1 FROM documents WHERE id=OLD.id AND org_id=OLD.org_id)
BEGIN DELETE FROM document_metric_links WHERE doc_id=OLD.id AND org_id=OLD.org_id; END;
--> statement-breakpoint
CREATE TRIGGER document_metric_links_applied_update BEFORE UPDATE ON document_metric_links
WHEN OLD.applied_at IS NOT NULL BEGIN SELECT RAISE(ABORT,'METRIC_LINK_APPLIED'); END;
--> statement-breakpoint
CREATE TRIGGER document_metric_links_applied_delete BEFORE DELETE ON document_metric_links
WHEN OLD.applied_at IS NOT NULL BEGIN SELECT RAISE(ABORT,'METRIC_LINK_APPLIED'); END;
