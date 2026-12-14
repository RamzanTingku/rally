CREATE TABLE "event_documents" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"event_id" char(26) NOT NULL,
	"name" varchar(160) NOT NULL,
	"file_key" varchar(200) NOT NULL,
	"content_type" varchar(60) NOT NULL,
	"size_bytes" integer NOT NULL,
	"shared_with_client" boolean DEFAULT false NOT NULL,
	"shared_booking_ids" char(26)[] DEFAULT '{}' NOT NULL,
	"uploaded_by" char(26) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_documents" ADD CONSTRAINT "event_documents_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_documents_event" ON "event_documents" USING btree ("tenant_id","event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_documents_key" ON "event_documents" USING btree ("file_key");