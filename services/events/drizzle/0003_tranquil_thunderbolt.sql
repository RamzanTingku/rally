CREATE TABLE "budget_alerts" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"event_id" char(26) NOT NULL,
	"threshold" integer NOT NULL,
	"spent_minor" bigint NOT NULL,
	"budget_minor" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "budget_alerts_once" ON "budget_alerts" USING btree ("tenant_id","event_id","threshold");--> statement-breakpoint
CREATE INDEX "budget_alerts_recent" ON "budget_alerts" USING btree ("tenant_id","created_at");