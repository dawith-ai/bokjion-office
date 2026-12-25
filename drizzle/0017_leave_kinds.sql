-- 연차가 아닌 휴가의 종류. 이름은 신청할 때 적힌 그대로 남긴다. 줄이 없으면 연차다.
CREATE TABLE `leave_details` (
  `org_id` text NOT NULL, `doc_id` text NOT NULL, `type_id` text NOT NULL, `name` text NOT NULL, `pay` text NOT NULL,
  PRIMARY KEY(`org_id`,`doc_id`)
);
--> statement-breakpoint
-- 승인된 휴가의 취소 신청. 이 신청서(doc_id)가 승인되면 그날(request_id)의 휴가는 없던 것이 된다.
CREATE TABLE `leave_cancellations` (
  `org_id` text NOT NULL, `doc_id` text NOT NULL, `request_id` text NOT NULL,
  PRIMARY KEY(`org_id`,`doc_id`,`request_id`)
);
--> statement-breakpoint
CREATE INDEX `leave_cancellations_request` ON `leave_cancellations` (`org_id`,`request_id`);
--> statement-breakpoint
CREATE TRIGGER hr_closed_leave_cancel_insert BEFORE INSERT ON leave_cancellations
WHEN EXISTS (SELECT 1 FROM hr_requests h JOIN hr_month_closures c ON c.org_id=h.org_id AND c.month=substr(h.work_date,1,7)
  WHERE h.org_id=NEW.org_id AND h.id=NEW.request_id AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER hr_closed_leave_cancel_update BEFORE UPDATE ON documents
WHEN OLD.status<>NEW.status AND EXISTS (SELECT 1 FROM leave_cancellations lc JOIN hr_requests h ON h.org_id=lc.org_id AND h.id=lc.request_id
  JOIN hr_month_closures c ON c.org_id=h.org_id AND c.month=substr(h.work_date,1,7)
  WHERE lc.org_id=OLD.org_id AND lc.doc_id=OLD.id AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'HR_MONTH_CLOSED'); END;
