CREATE TABLE "invoice_lines" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"invoice_id" char(26) NOT NULL,
	"position" integer NOT NULL,
	"description" varchar(300) NOT NULL,
	"qty_milli" integer NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"vat_bp" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"year" integer NOT NULL,
	"seq" integer NOT NULL,
	"quote_id" char(26),
	"event_id" char(26),
	"client_name" varchar(120) NOT NULL,
	"client_email" varchar(254),
	"client_phone" varchar(20),
	"title" varchar(160) NOT NULL,
	"currency" char(3) NOT NULL,
	"issue_date" date NOT NULL,
	"due_date" date NOT NULL,
	"status" varchar(16) NOT NULL,
	"subtotal_minor" bigint NOT NULL,
	"vat_minor" bigint NOT NULL,
	"total_minor" bigint NOT NULL,
	"paid_minor" bigint DEFAULT 0 NOT NULL,
	"notes" text,
	"sent_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"void_reason" varchar(200),
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" char(26) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"invoice_id" char(26) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"method" varchar(12) NOT NULL,
	"paid_on" date NOT NULL,
	"reference" varchar(120),
	"recorded_by" char(26) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_lines_invoice" ON "invoice_lines" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_tenant_year_seq" ON "invoices" USING btree ("tenant_id","year","seq");--> statement-breakpoint
CREATE INDEX "invoices_tenant_due" ON "invoices" USING btree ("tenant_id","status","due_date");--> statement-breakpoint
CREATE INDEX "invoices_quote" ON "invoices" USING btree ("tenant_id","quote_id");--> statement-breakpoint
CREATE INDEX "payments_invoice" ON "payments" USING btree ("tenant_id","invoice_id");