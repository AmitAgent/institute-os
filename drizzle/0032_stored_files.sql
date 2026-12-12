CREATE TABLE "stored_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"purpose" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"uploaded_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stored_files_storage_key_key" UNIQUE("storage_key"),
	CONSTRAINT "stored_files_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stored_files_key_in_tenant" CHECK ("stored_files"."storage_key" LIKE 'tenants/' || "stored_files"."tenant_id"::text || '/%' AND "stored_files"."storage_key" !~ '\.\.'),
	CONSTRAINT "stored_files_purpose_valid" CHECK ("stored_files"."purpose" IN ('homework', 'resource')),
	CONSTRAINT "stored_files_size_valid" CHECK ("stored_files"."size_bytes" > 0 AND "stored_files"."size_bytes" <= 10485760),
	CONSTRAINT "stored_files_name_valid" CHECK (char_length("stored_files"."file_name") BETWEEN 1 AND 100 AND "stored_files"."file_name" !~ '[/\\]'),
	CONSTRAINT "stored_files_sha256_valid" CHECK ("stored_files"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stored_files_tenant_idx" ON "stored_files" USING btree ("tenant_id","created_at");--> statement-breakpoint
-- Phase 23A.1 (ADR-0030). File metadata never changes and is never deleted (items that used a file keep pointing at
-- it). Down path (not run automatically): drizzle/down/0032_stored_files.down.sql
CREATE FUNCTION stored_files_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'stored file metadata never changes and is never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'stored_files_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stored_files_no_change BEFORE UPDATE OR DELETE ON stored_files FOR EACH ROW EXECUTE FUNCTION stored_files_frozen();
