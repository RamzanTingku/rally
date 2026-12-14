CREATE TABLE "tenant_plans" (
	"tenant_id" char(26) PRIMARY KEY NOT NULL,
	"plan" varchar(20) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
