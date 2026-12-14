ALTER TABLE "expenses" ADD COLUMN "split_group" char(26);--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "rebillable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "rebilled_invoice_id" char(26);