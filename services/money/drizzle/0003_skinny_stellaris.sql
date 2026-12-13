CREATE TABLE "expenses" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"event_id" char(26) NOT NULL,
	"description" varchar(200) NOT NULL,
	"paid_to" varchar(160),
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"method" varchar(12) NOT NULL,
	"paid_on" date NOT NULL,
	"recorded_by" char(26) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "expenses_event" ON "expenses" USING btree ("tenant_id","event_id");