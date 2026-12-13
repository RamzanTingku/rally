CREATE TABLE "catalog_items" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"kind" varchar(10) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"category" varchar(60),
	"unit" varchar(12) NOT NULL,
	"currency" char(3) NOT NULL,
	"price_minor" bigint,
	"cost_minor" bigint,
	"vendor_name" varchar(120),
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog_package_items" (
	"tenant_id" char(26) NOT NULL,
	"package_id" char(26) NOT NULL,
	"item_id" char(26) NOT NULL,
	"qty_milli" integer NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "catalog_package_items_package_id_item_id_pk" PRIMARY KEY("package_id","item_id")
);
--> statement-breakpoint
ALTER TABLE "catalog_package_items" ADD CONSTRAINT "catalog_package_items_package_id_catalog_items_id_fk" FOREIGN KEY ("package_id") REFERENCES "catalog_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_package_items" ADD CONSTRAINT "catalog_package_items_item_id_catalog_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "catalog_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_items_tenant" ON "catalog_items" USING btree ("tenant_id","kind","name");