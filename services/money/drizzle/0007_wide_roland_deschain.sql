CREATE TABLE "online_payments" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"invoice_id" char(26) NOT NULL,
	"quote_id" char(26) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"status" varchar(10) DEFAULT 'pending' NOT NULL,
	"val_id" varchar(80),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "online_payments_invoice" ON "online_payments" USING btree ("tenant_id","invoice_id");