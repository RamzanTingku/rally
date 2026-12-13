CREATE TABLE "invites" (
	"id" char(26) PRIMARY KEY NOT NULL,
	"tenant_id" char(26) NOT NULL,
	"email" varchar(254) NOT NULL,
	"role" varchar(30) NOT NULL,
	"token_hash" char(64) NOT NULL,
	"invited_by" char(26) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	CONSTRAINT "invites_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE INDEX "invites_tenant" ON "invites" USING btree ("tenant_id");