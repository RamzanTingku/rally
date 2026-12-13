CREATE TABLE "guests" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"event_id" char(26) NOT NULL,
	"name" varchar(120) NOT NULL,
	"phone" varchar(20),
	"guest_group" varchar(60),
	"plus_ones" integer DEFAULT 0 NOT NULL,
	"rsvp" varchar(8) DEFAULT 'pending' NOT NULL,
	"notes" varchar(500),
	"token" varchar(64) NOT NULL,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "guests_token" ON "guests" USING btree ("token");--> statement-breakpoint
CREATE INDEX "guests_event" ON "guests" USING btree ("tenant_id","event_id");