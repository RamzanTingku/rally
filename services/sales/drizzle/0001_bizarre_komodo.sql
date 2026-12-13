CREATE TABLE "quote_lines" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"quote_id" char(26) NOT NULL,
	"position" integer NOT NULL,
	"section" varchar(80),
	"catalog_item_id" char(26),
	"name" varchar(160) NOT NULL,
	"description" text,
	"unit" varchar(12) NOT NULL,
	"qty_milli" integer NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"unit_cost_minor" bigint NOT NULL,
	"discount_bp" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"number" integer NOT NULL,
	"lead_id" char(26),
	"client_name" varchar(120) NOT NULL,
	"client_phone" varchar(20),
	"client_email" varchar(254),
	"title" varchar(160) NOT NULL,
	"event_date" varchar(10),
	"guests" integer NOT NULL,
	"currency" char(3) NOT NULL,
	"discount_bp" integer DEFAULT 0 NOT NULL,
	"vat_bp" integer NOT NULL,
	"notes" text,
	"terms" text,
	"valid_until" varchar(10) NOT NULL,
	"status" varchar(12) NOT NULL,
	"total_minor" bigint NOT NULL,
	"margin_minor" bigint NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" char(26) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quote_lines_quote" ON "quote_lines" USING btree ("quote_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_tenant_number" ON "quotes" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE INDEX "quotes_tenant_updated" ON "quotes" USING btree ("tenant_id","updated_at");