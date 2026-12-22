CREATE TABLE `document_registrations` (
	`doc_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`year` integer NOT NULL,
	`sequence` integer NOT NULL,
	`registered_at` text NOT NULL,
	`source` text NOT NULL,
	FOREIGN KEY (`doc_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_registration_number` ON `document_registrations` (`org_id`,`year`,`sequence`);--> statement-breakpoint
CREATE INDEX `audit_document_timeline` ON `audit` (`org_id`,`document_id`,`created_at`,`id`);
--> statement-breakpoint
-- Backfill historical records. Prefer the earliest linked audit event, or fall back to
-- the original creation date. "legacy" explicitly distinguishes this from live assignment.
INSERT INTO document_registrations(doc_id,org_id,year,sequence,registered_at,source)
WITH historical AS (
  SELECT d.id AS doc_id,d.org_id,
    COALESCE((SELECT MIN(a.created_at) FROM audit a
      WHERE a.org_id=d.org_id AND a.document_id=d.id
        AND strftime('%Y',a.created_at,'+09:00') IS NOT NULL),
      CASE WHEN strftime('%Y',d.created_at,'+09:00') IS NOT NULL THEN d.created_at ELSE d.updated_at END) AS registered_at
  FROM documents d
), annual AS (
  SELECT *,CAST(strftime('%Y',registered_at,'+09:00') AS INTEGER) AS year FROM historical
)
SELECT doc_id,org_id,year,
  ROW_NUMBER() OVER(PARTITION BY org_id,year ORDER BY registered_at,doc_id),
  registered_at,'legacy'
FROM annual;
--> statement-breakpoint
-- SQLite serializes writers; this INSERT runs in the same statement/transaction
-- as submission, so rolls back with rejected or failed submissions.
CREATE TRIGGER document_registration_assign
AFTER INSERT ON documents
BEGIN
  INSERT INTO document_registrations(doc_id,org_id,year,sequence,registered_at,source)
  VALUES (
    NEW.id, NEW.org_id, CAST(strftime('%Y',NEW.updated_at,'+09:00') AS INTEGER),
    (SELECT COALESCE(MAX(sequence),0)+1 FROM document_registrations
     WHERE org_id=NEW.org_id AND year=CAST(strftime('%Y',NEW.updated_at,'+09:00') AS INTEGER)),
    NEW.updated_at,'submitted'
  );
END;
--> statement-breakpoint
CREATE TRIGGER document_registration_insert_guard
BEFORE INSERT ON document_registrations
WHEN NEW.source NOT IN ('submitted','legacy') OR NEW.sequence < 1
  OR strftime('%Y',NEW.registered_at,'+09:00') IS NULL
  OR NEW.year <> CAST(strftime('%Y',NEW.registered_at,'+09:00') AS INTEGER)
  OR NOT EXISTS(SELECT 1 FROM documents WHERE id=NEW.doc_id AND org_id=NEW.org_id)
  OR EXISTS(SELECT 1 FROM document_registrations WHERE doc_id=NEW.doc_id OR (org_id=NEW.org_id AND year=NEW.year AND sequence=NEW.sequence))
BEGIN
  SELECT RAISE(ABORT,'invalid or duplicate document registration');
END;
--> statement-breakpoint
CREATE TRIGGER document_registration_immutable_update
BEFORE UPDATE ON document_registrations
BEGIN
  SELECT RAISE(ABORT,'document registration is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER document_registration_immutable_delete
BEFORE DELETE ON document_registrations
BEGIN
  SELECT RAISE(ABORT,'document registration is immutable');
END;
--> statement-breakpoint
CREATE TRIGGER document_registration_document_identity
BEFORE UPDATE OF id,org_id ON documents
WHEN NEW.id<>OLD.id OR NEW.org_id<>OLD.org_id
BEGIN
  SELECT RAISE(ABORT,'registered document identity is immutable');
END;
