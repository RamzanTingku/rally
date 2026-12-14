ALTER TABLE "vendor_bookings" ADD COLUMN "po_number" integer;--> statement-breakpoint
-- Number the bookings that already exist, oldest first, per agency (FR-7.3).
UPDATE "vendor_bookings" b SET "po_number" = n.rn
FROM (SELECT id, row_number() OVER (PARTITION BY tenant_id ORDER BY created_at, id) AS rn FROM "vendor_bookings") n
WHERE b.id = n.id;--> statement-breakpoint
ALTER TABLE "vendor_bookings" ALTER COLUMN "po_number" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_bookings_po" ON "vendor_bookings" USING btree ("tenant_id","po_number");
