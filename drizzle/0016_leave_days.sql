-- 여러 날 휴가를 문서 하나로 올리면 날마다 한 줄씩 남는다.
DROP INDEX `hr_doc`;
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_doc` ON `hr_requests` (`org_id`,`doc_id`,`work_date`);
