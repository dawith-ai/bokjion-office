-- 통장. 닫은 통장도 지난 장부에 나와야 하므로 지우지 않는다.
CREATE TABLE `bank_accounts` (
  `id` text PRIMARY KEY NOT NULL, `org_id` text NOT NULL, `name` text NOT NULL, `bank` text NOT NULL, `number` text NOT NULL,
  `fund` text NOT NULL, `closed` integer NOT NULL, `version` integer NOT NULL, `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bank_accounts_name` ON `bank_accounts` (`org_id`,`name`);
--> statement-breakpoint
CREATE TABLE `bank_openings` (
  `org_id` text NOT NULL, `year` integer NOT NULL, `bank_id` text NOT NULL, `amount` integer NOT NULL,
  PRIMARY KEY(`org_id`,`year`,`bank_id`)
);
--> statement-breakpoint
-- 지급·수납한 건이 어느 통장에서 오갔는지. 줄이 없으면 아직 정하지 않은 것이다.
CREATE TABLE `entry_banks` (
  `org_id` text NOT NULL, `doc_id` text NOT NULL, `bank_id` text NOT NULL,
  PRIMARY KEY(`org_id`,`doc_id`)
);
--> statement-breakpoint
-- 통장끼리 옮긴 돈. 수입이나 지출이 아니다.
CREATE TABLE `bank_transfers` (
  `id` text PRIMARY KEY NOT NULL, `org_id` text NOT NULL, `day` text NOT NULL, `from_id` text NOT NULL, `to_id` text NOT NULL,
  `amount` integer NOT NULL, `note` text NOT NULL, `actor_id` text NOT NULL, `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `bank_transfers_day` ON `bank_transfers` (`org_id`,`day`);
--> statement-breakpoint
CREATE TABLE `parties` (
  `id` text PRIMARY KEY NOT NULL, `org_id` text NOT NULL, `name` text NOT NULL, `biz_no` text NOT NULL, `owner` text NOT NULL, `phone` text NOT NULL,
  `bank` text NOT NULL, `number` text NOT NULL, `holder` text NOT NULL, `donor_kind` text NOT NULL, `note` text NOT NULL, `hidden` integer NOT NULL, `version` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `parties_name` ON `parties` (`org_id`,`name`);
--> statement-breakpoint
-- 법정 결산서: 기관이 고른 과목표, 기관 과목과 법정 목의 짝, 재원이 결산서의 어느 칸인지.
CREATE TABLE `account_charts` (
  `org_id` text PRIMARY KEY NOT NULL, `chart` text NOT NULL, `version` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `account_codes` (
  `org_id` text NOT NULL, `type` text NOT NULL, `account` text NOT NULL, `code` text NOT NULL,
  PRIMARY KEY(`org_id`,`type`,`account`)
);
--> statement-breakpoint
CREATE TABLE `fund_classes` (
  `org_id` text NOT NULL, `fund` text NOT NULL, `class` text NOT NULL,
  PRIMARY KEY(`org_id`,`fund`)
);
--> statement-breakpoint
CREATE TABLE `account_closures` (
  `org_id` text NOT NULL, `month` text NOT NULL, `status` text NOT NULL, `version` integer NOT NULL, `actor_id` text NOT NULL,
  `changed_at` text NOT NULL, `reason` text NOT NULL,
  PRIMARY KEY(`org_id`,`month`)
);
--> statement-breakpoint
-- 마감한 달. 처음 넣는 이월금과 통장 지정은 빈 곳을 채우는 일이라 막지 않고, 이미 넣은 값을 바꾸거나 지우는 것만 막는다.
-- 결의서 없이 집행한 옛 지출의 날짜는 장부(ledgers.mjs)처럼 회계연도 안으로 맞춘다.
CREATE TRIGGER acc_closed_journal_insert BEFORE INSERT ON journal
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.entry_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_journal_update BEFORE UPDATE ON journal
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.entry_date,1,7) AND c.status='closed') OR EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.entry_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_journal_delete BEFORE DELETE ON journal
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.entry_date,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_bank_transfers_insert BEFORE INSERT ON bank_transfers
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.day,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_bank_transfers_update BEFORE UPDATE ON bank_transfers
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.day,1,7) AND c.status='closed') OR EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=NEW.org_id AND c.month=substr(NEW.day,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_bank_transfers_delete BEFORE DELETE ON bank_transfers
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=OLD.org_id AND c.month=substr(OLD.day,1,7) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_entry_banks_update BEFORE UPDATE ON entry_banks
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=OLD.org_id AND c.month=coalesce((SELECT substr(j.entry_date,1,7) FROM journal j WHERE j.org_id=OLD.org_id AND j.doc_id=OLD.doc_id),(SELECT substr(max(p.year||'-01-01',min(p.year||'-12-31',date(e.paid_at,'+9 hours'))),1,7) FROM expenses e JOIN budget_lines l ON l.org_id=e.org_id AND l.id=e.line_id JOIN projects p ON p.org_id=l.org_id AND p.id=l.project_id WHERE e.org_id=OLD.org_id AND e.doc_id=OLD.doc_id)) AND c.status='closed') OR EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=NEW.org_id AND c.month=coalesce((SELECT substr(j.entry_date,1,7) FROM journal j WHERE j.org_id=NEW.org_id AND j.doc_id=NEW.doc_id),(SELECT substr(max(p.year||'-01-01',min(p.year||'-12-31',date(e.paid_at,'+9 hours'))),1,7) FROM expenses e JOIN budget_lines l ON l.org_id=e.org_id AND l.id=e.line_id JOIN projects p ON p.org_id=l.org_id AND p.id=l.project_id WHERE e.org_id=NEW.org_id AND e.doc_id=NEW.doc_id)) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_entry_banks_delete BEFORE DELETE ON entry_banks
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=OLD.org_id AND c.month=coalesce((SELECT substr(j.entry_date,1,7) FROM journal j WHERE j.org_id=OLD.org_id AND j.doc_id=OLD.doc_id),(SELECT substr(max(p.year||'-01-01',min(p.year||'-12-31',date(e.paid_at,'+9 hours'))),1,7) FROM expenses e JOIN budget_lines l ON l.org_id=e.org_id AND l.id=e.line_id JOIN projects p ON p.org_id=l.org_id AND p.id=l.project_id WHERE e.org_id=OLD.org_id AND e.doc_id=OLD.doc_id)) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_bank_openings_update BEFORE UPDATE ON bank_openings
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=OLD.org_id AND substr(c.month,1,4)=CAST(OLD.year AS TEXT) AND c.status='closed') OR EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=NEW.org_id AND substr(c.month,1,4)=CAST(NEW.year AS TEXT) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_bank_openings_delete BEFORE DELETE ON bank_openings
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=OLD.org_id AND substr(c.month,1,4)=CAST(OLD.year AS TEXT) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_ledger_openings_update BEFORE UPDATE ON ledger_openings
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=OLD.org_id AND substr(c.month,1,4)=CAST(OLD.year AS TEXT) AND c.status='closed') OR EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=NEW.org_id AND substr(c.month,1,4)=CAST(NEW.year AS TEXT) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
--> statement-breakpoint
CREATE TRIGGER acc_closed_ledger_openings_delete BEFORE DELETE ON ledger_openings
WHEN EXISTS (SELECT 1 FROM account_closures c WHERE c.org_id=OLD.org_id AND substr(c.month,1,4)=CAST(OLD.year AS TEXT) AND c.status='closed')
BEGIN SELECT RAISE(ABORT,'ACC_MONTH_CLOSED'); END;
