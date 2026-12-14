CREATE TABLE "assignment_rules" (
	"tenant_id" char(26) PRIMARY KEY NOT NULL,
	"mode" varchar(12) DEFAULT 'off' NOT NULL,
	"members" char(26)[] DEFAULT '{}' NOT NULL,
	"by_form" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"turn" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
