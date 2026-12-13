CREATE TABLE "tenants" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"slug" varchar(40) NOT NULL,
	"name" varchar(120) NOT NULL,
	"country" char(2) NOT NULL,
	"currency" char(3) NOT NULL,
	"contact_email" varchar(254) NOT NULL,
	"business_type" varchar(40) NOT NULL,
	"plan" varchar(20) NOT NULL,
	"status" varchar(20) NOT NULL,
	"trial_ends_at" timestamp with time zone,
	"owner_user_id" char(26) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_slug_unique" UNIQUE("slug")
);
