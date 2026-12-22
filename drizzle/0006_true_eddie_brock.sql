CREATE TABLE `hr_month_closures` (
	`org_id` text NOT NULL,
	`month` text NOT NULL,
	`status` text NOT NULL,
	`version` integer NOT NULL,
	`actor_id` text NOT NULL,
	`changed_at` text NOT NULL,
	`reason` text NOT NULL,
	PRIMARY KEY(`org_id`, `month`)
);

--> statement-breakpoint
CREATE TRIGGER hr_closed_attendance_insert BEFORE INSERT ON attendance
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.work_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_attendance_update BEFORE UPDATE ON attendance
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.work_date,1,7) AND c.status='closed') OR EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.work_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_attendance_delete BEFORE DELETE ON attendance
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.work_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_hr_requests_insert BEFORE INSERT ON hr_requests
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.work_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_hr_requests_update BEFORE UPDATE ON hr_requests
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.work_date,1,7) AND c.status='closed') OR EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.work_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_hr_requests_delete BEFORE DELETE ON hr_requests
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.work_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_attendance_corrections_insert BEFORE INSERT ON attendance_corrections
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.work_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_attendance_corrections_update BEFORE UPDATE ON attendance_corrections
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.work_date,1,7) AND c.status='closed') OR EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.work_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_attendance_corrections_delete BEFORE DELETE ON attendance_corrections
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.work_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_overtime_modes_insert BEFORE INSERT ON overtime_modes
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.month,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_overtime_modes_update BEFORE UPDATE ON overtime_modes
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.month,1,7) AND c.status='closed') OR EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.month,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_overtime_modes_delete BEFORE DELETE ON overtime_modes
WHEN EXISTS (SELECT 1 FROM hr_month_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.month,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_documents_update BEFORE UPDATE ON documents
WHEN OLD.status<>NEW.status AND (EXISTS(SELECT 1 FROM hr_requests h JOIN hr_month_closures c ON c.org_id=h.org_id AND c.month=substr(h.work_date,1,7) WHERE h.org_id=OLD.org_id AND h.doc_id=OLD.id AND c.status='closed') OR EXISTS(SELECT 1 FROM attendance_corrections h JOIN hr_month_closures c ON c.org_id=h.org_id AND c.month=substr(h.work_date,1,7) WHERE h.org_id=OLD.org_id AND h.doc_id=OLD.id AND c.status='closed'))
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;

--> statement-breakpoint
CREATE TRIGGER hr_closed_documents_delete BEFORE DELETE ON documents
WHEN (EXISTS(SELECT 1 FROM hr_requests h JOIN hr_month_closures c ON c.org_id=h.org_id AND c.month=substr(h.work_date,1,7) WHERE h.org_id=OLD.org_id AND h.doc_id=OLD.id AND c.status='closed') OR EXISTS(SELECT 1 FROM attendance_corrections h JOIN hr_month_closures c ON c.org_id=h.org_id AND c.month=substr(h.work_date,1,7) WHERE h.org_id=OLD.org_id AND h.doc_id=OLD.id AND c.status='closed'))
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;
