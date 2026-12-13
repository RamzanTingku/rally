CREATE TABLE "bill_payments" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"bill_id" char(26) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"method" varchar(12) NOT NULL,
	"paid_on" date NOT NULL,
	"paid_by" char(26) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_bills" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"booking_id" char(26) NOT NULL,
	"reference" varchar(60),
	"amount_minor" bigint NOT NULL,
	"paid_minor" bigint DEFAULT 0 NOT NULL,
	"currency" char(3) NOT NULL,
	"due_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_bill_id_vendor_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "vendor_bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_booking_id_vendor_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "vendor_bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_payments_bill" ON "bill_payments" USING btree ("tenant_id","bill_id");--> statement-breakpoint
CREATE INDEX "vendor_bills_due" ON "vendor_bills" USING btree ("tenant_id","due_date");