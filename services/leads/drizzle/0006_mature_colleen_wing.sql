ALTER TABLE "leads" ADD COLUMN "assignee_user_id" char(26);--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "tags" varchar(40)[] DEFAULT '{}'::varchar[] NOT NULL;