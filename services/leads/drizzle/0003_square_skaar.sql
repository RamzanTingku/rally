ALTER TABLE "forms" ADD COLUMN "opens_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "forms" ADD COLUMN "closes_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "forms" ADD COLUMN "capacity" integer;--> statement-breakpoint
ALTER TABLE "forms" ADD COLUMN "one_per_phone" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "forms" ADD COLUMN "language" varchar(5) DEFAULT 'en' NOT NULL;