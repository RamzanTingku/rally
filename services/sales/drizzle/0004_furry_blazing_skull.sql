DROP INDEX "quotes_tenant_number";--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "previous_id" char(26);--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "change_note" text;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "changes_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "accepted_name" varchar(120);--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "accepted_ip" varchar(45);--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_tenant_number_revision" ON "quotes" USING btree ("tenant_id","number","revision");