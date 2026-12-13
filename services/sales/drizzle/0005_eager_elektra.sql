CREATE TABLE "quote_settings" (
	"tenant_id" char(26) PRIMARY KEY NOT NULL,
	"min_margin_bp" integer DEFAULT 1500 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "margin_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "margin_requested_by" char(26);--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "margin_decision" varchar(10);--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "margin_decided_by" char(26);--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "margin_decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "margin_decided_version" integer;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "margin_decision_note" varchar(300);