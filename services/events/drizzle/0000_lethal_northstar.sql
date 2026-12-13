CREATE TABLE "events" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"quote_id" char(26),
	"lead_id" char(26),
	"name" varchar(160) NOT NULL,
	"type" varchar(16) NOT NULL,
	"start_date" date,
	"end_date" date,
	"venue" varchar(200),
	"client_name" varchar(120) NOT NULL,
	"client_phone" varchar(20),
	"client_email" varchar(254),
	"guests" integer DEFAULT 0 NOT NULL,
	"status" varchar(12) NOT NULL,
	"currency" char(3) NOT NULL,
	"revenue_minor" bigint DEFAULT 0 NOT NULL,
	"budget_minor" bigint DEFAULT 0 NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "events_tenant_quote" ON "events" USING btree ("tenant_id","quote_id");--> statement-breakpoint
CREATE INDEX "events_tenant_start" ON "events" USING btree ("tenant_id","start_date");