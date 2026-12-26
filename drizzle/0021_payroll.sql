-- 급여. 본문은 JSON이고 규칙은 lib/payroll.mjs에 있다.
-- 4대보험 요율. from_month부터 다음 줄이 나올 때까지 쓴다.
CREATE TABLE `pay_rates` (
  `org_id` text NOT NULL, `from_month` text NOT NULL, `body` text NOT NULL, `version` integer NOT NULL,
  PRIMARY KEY(`org_id`,`from_month`)
);
--> statement-breakpoint
-- 직원별 급여 기준. 급여가 바뀌면 바뀐 달로 새 줄을 넣는다.
CREATE TABLE `pay_profiles` (
  `org_id` text NOT NULL, `user_id` text NOT NULL, `from_month` text NOT NULL, `body` text NOT NULL, `version` integer NOT NULL,
  PRIMARY KEY(`org_id`,`user_id`,`from_month`)
);
--> statement-breakpoint
CREATE TABLE `pay_months` (
  `org_id` text NOT NULL, `month` text NOT NULL, `status` text NOT NULL, `pay_day` text NOT NULL, `version` integer NOT NULL,
  `actor_id` text NOT NULL, `changed_at` text NOT NULL, `reason` text NOT NULL,
  PRIMARY KEY(`org_id`,`month`)
);
--> statement-breakpoint
-- input은 사람이 넣은 값, body는 저장할 때 계산한 명세서다. 나중에 기준이 바뀌어도 body는 그대로다.
CREATE TABLE `pay_slips` (
  `org_id` text NOT NULL, `month` text NOT NULL, `user_id` text NOT NULL, `input` text NOT NULL, `body` text NOT NULL,
  `version` integer NOT NULL, `read_at` text,
  PRIMARY KEY(`org_id`,`month`,`user_id`)
);
--> statement-breakpoint
CREATE INDEX `pay_slips_user` ON `pay_slips` (`org_id`,`user_id`,`month`);
--> statement-breakpoint
CREATE TRIGGER pay_confirmed_insert BEFORE INSERT ON pay_slips
WHEN EXISTS (SELECT 1 FROM pay_months p WHERE p.org_id=NEW.org_id AND p.month=NEW.month AND p.status='confirmed')
BEGIN SELECT RAISE(ABORT,'PAY_MONTH_CONFIRMED'); END;
--> statement-breakpoint
CREATE TRIGGER pay_confirmed_update BEFORE UPDATE OF org_id,month,user_id,input,body,version ON pay_slips
WHEN EXISTS (SELECT 1 FROM pay_months p WHERE p.org_id=OLD.org_id AND p.month=OLD.month AND p.status='confirmed')
BEGIN SELECT RAISE(ABORT,'PAY_MONTH_CONFIRMED'); END;
--> statement-breakpoint
CREATE TRIGGER pay_confirmed_delete BEFORE DELETE ON pay_slips
WHEN EXISTS (SELECT 1 FROM pay_months p WHERE p.org_id=OLD.org_id AND p.month=OLD.month AND p.status='confirmed')
BEGIN SELECT RAISE(ABORT,'PAY_MONTH_CONFIRMED'); END;
