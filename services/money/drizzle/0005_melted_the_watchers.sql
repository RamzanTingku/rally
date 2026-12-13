CREATE TABLE "expense_limits" (
	"tenant_id" char(26) NOT NULL,
	"role" varchar(20) NOT NULL,
	"limit_minor" bigint,
	CONSTRAINT "expense_limits_tenant_id_role_pk" PRIMARY KEY("tenant_id","role")
);
--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "status" varchar(10) DEFAULT 'approved' NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "reviewed_by" char(26);--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "review_comment" varchar(300);