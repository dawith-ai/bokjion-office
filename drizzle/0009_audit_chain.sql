CREATE TABLE `audit_chain` (`org_id` text NOT NULL,`seq` integer NOT NULL,`audit_id` text NOT NULL,
 `prev_hash` text NOT NULL,`hash` text NOT NULL,`sealed_at` text NOT NULL, PRIMARY KEY(`org_id`,`seq`));
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_chain_audit` ON `audit_chain` (`org_id`,`audit_id`);
--> statement-breakpoint
CREATE TRIGGER audit_append_only_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'AUDIT_APPEND_ONLY'); END;
--> statement-breakpoint
CREATE TRIGGER audit_append_only_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'AUDIT_APPEND_ONLY'); END;
--> statement-breakpoint
CREATE TRIGGER audit_chain_append_only_update BEFORE UPDATE ON audit_chain BEGIN SELECT RAISE(ABORT,'AUDIT_APPEND_ONLY'); END;
--> statement-breakpoint
CREATE TRIGGER audit_chain_append_only_delete BEFORE DELETE ON audit_chain BEGIN SELECT RAISE(ABORT,'AUDIT_APPEND_ONLY'); END;
--> statement-breakpoint
CREATE TRIGGER audit_chain_order BEFORE INSERT ON audit_chain
WHEN NEW.seq<>(SELECT COALESCE(MAX(seq),0)+1 FROM audit_chain WHERE org_id=NEW.org_id)
 OR NEW.prev_hash<>COALESCE((SELECT hash FROM audit_chain WHERE org_id=NEW.org_id AND seq=NEW.seq-1),
   '0000000000000000000000000000000000000000000000000000000000000000')
 OR NOT EXISTS(SELECT 1 FROM audit WHERE id=NEW.audit_id AND org_id=NEW.org_id)
BEGIN SELECT RAISE(IGNORE); END;
