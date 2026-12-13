CREATE TABLE "mentions" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"lead_id" char(26) NOT NULL,
	"user_id" char(26) NOT NULL,
	"by_user_id" char(26) NOT NULL,
	"text" varchar(300) NOT NULL,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mentions" ADD CONSTRAINT "mentions_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mentions_for" ON "mentions" USING btree ("tenant_id","user_id","seen_at");