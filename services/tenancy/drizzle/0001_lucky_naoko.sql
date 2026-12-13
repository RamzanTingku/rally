CREATE TABLE "branding" (
	"tenant_id" char(26) PRIMARY KEY NOT NULL,
	"color" char(7),
	"logo_url" varchar(500),
	"sender_name" varchar(80),
	"footer" varchar(300),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
