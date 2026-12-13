CREATE TABLE "payment_claims" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"invoice_id" char(26) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"method" varchar(12) NOT NULL,
	"reference" varchar(120) NOT NULL,
	"paid_on" date NOT NULL,
	"status" varchar(10) DEFAULT 'pending' NOT NULL,
	"note" varchar(300),
	"payment_id" char(26),
	"decided_by" char(26),
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment_claims" ADD CONSTRAINT "payment_claims_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_claims_status" ON "payment_claims" USING btree ("tenant_id","status");