CREATE TABLE "staff_transfers" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"from_party" varchar(26) NOT NULL,
	"to_party" varchar(26) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"note" varchar(200),
	"paid_on" date NOT NULL,
	"recorded_by" char(26) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "paid_personally" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "staff_transfers_tenant" ON "staff_transfers" USING btree ("tenant_id","currency");