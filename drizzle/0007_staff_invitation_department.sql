CREATE TABLE `invitation_departments` (
	`org_id` text NOT NULL,
	`email` text NOT NULL,
	`department_id` text NOT NULL,
	PRIMARY KEY(`org_id`, `email`),
	FOREIGN KEY (`org_id`,`email`) REFERENCES `invitations`(`org_id`,`email`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`,`department_id`) REFERENCES `departments`(`org_id`,`id`) ON UPDATE no action ON DELETE cascade
);

--> statement-breakpoint
-- Only a newly inserted, authenticated member receives the invitation's optional
-- department. Existing members are never updated by an invitation.
CREATE TRIGGER invitation_assign_department AFTER INSERT ON members
WHEN EXISTS(SELECT 1 FROM invitation_departments i WHERE i.org_id=NEW.org_id AND i.email=NEW.email)
BEGIN
  INSERT INTO member_departments(org_id,user_id,department_id)
  SELECT NEW.org_id,NEW.user_id,i.department_id
  FROM invitation_departments i
  JOIN departments d ON d.org_id=i.org_id AND d.id=i.department_id
  WHERE i.org_id=NEW.org_id AND i.email=NEW.email;
END;
