-- Phase 09: admission enquiries and database-backed rate limit counters (docs/decisions/0008-admission-enquiry.md).
-- An enquiry is NOT a student: no student or guardian rows exist yet. It holds the minimum a family must give for the
-- institute to call back, plus the exact consent wording shown. Branch and program are optional interest and use composite
-- foreign keys, so an enquiry can never point at another institute's branch or program.
-- After an enquiry is submitted only its status may change (trigger below), so staff cannot rewrite a family's details.
-- rate_limit_counters holds hashed visitor buckets only (no addresses, no phone numbers) and is cleaned up by the app.
-- Down path (not run automatically): drizzle/down/0006_admission_enquiries.down.sql

CREATE TABLE "admission_enquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid,
	"program_id" uuid,
	"child_name" text NOT NULL,
	"guardian_name" text NOT NULL,
	"phone" text NOT NULL,
	"message" text,
	"status" text DEFAULT 'new' NOT NULL,
	"source" text DEFAULT 'public_form' NOT NULL,
	"consent_notice_text" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admission_enquiries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "admission_enquiries_child_name_valid" CHECK (btrim("admission_enquiries"."child_name") <> '' AND char_length("admission_enquiries"."child_name") <= 100),
	CONSTRAINT "admission_enquiries_guardian_name_valid" CHECK (btrim("admission_enquiries"."guardian_name") <> '' AND char_length("admission_enquiries"."guardian_name") <= 100),
	CONSTRAINT "admission_enquiries_phone_valid" CHECK ("admission_enquiries"."phone" ~ '^[0-9+()\-\s]{7,20}$'),
	CONSTRAINT "admission_enquiries_message_length" CHECK (char_length("admission_enquiries"."message") <= 1000),
	CONSTRAINT "admission_enquiries_status_valid" CHECK ("admission_enquiries"."status" IN ('new', 'contacted', 'closed', 'spam')),
	CONSTRAINT "admission_enquiries_source_valid" CHECK ("admission_enquiries"."source" IN ('public_form')),
	CONSTRAINT "admission_enquiries_consent_text_valid" CHECK (btrim("admission_enquiries"."consent_notice_text") <> '' AND char_length("admission_enquiries"."consent_notice_text") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "rate_limit_counters" (
	"tenant_id" uuid NOT NULL,
	"bucket" text NOT NULL,
	"window_started_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"hits" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "rate_limit_counters_pkey" PRIMARY KEY("tenant_id","bucket"),
	CONSTRAINT "rate_limit_counters_hits_positive" CHECK ("rate_limit_counters"."hits" >= 1),
	CONSTRAINT "rate_limit_counters_bucket_length" CHECK (char_length("rate_limit_counters"."bucket") BETWEEN 1 AND 200)
);
--> statement-breakpoint
ALTER TABLE "admission_enquiries" ADD CONSTRAINT "admission_enquiries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_enquiries" ADD CONSTRAINT "admission_enquiries_tenant_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_enquiries" ADD CONSTRAINT "admission_enquiries_tenant_program_fk" FOREIGN KEY ("tenant_id","program_id") REFERENCES "public"."programs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_limit_counters" ADD CONSTRAINT "rate_limit_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admission_enquiries_tenant_status_created_idx" ON "admission_enquiries" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
CREATE INDEX "rate_limit_counters_window_idx" ON "rate_limit_counters" USING btree ("window_started_at");
--> statement-breakpoint
CREATE TRIGGER "admission_enquiries_set_updated_at"
BEFORE UPDATE ON "admission_enquiries"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE FUNCTION "admission_enquiries_only_status_changes"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.program_id IS DISTINCT FROM OLD.program_id
     OR NEW.child_name IS DISTINCT FROM OLD.child_name
     OR NEW.guardian_name IS DISTINCT FROM OLD.guardian_name
     OR NEW.phone IS DISTINCT FROM OLD.phone
     OR NEW.message IS DISTINCT FROM OLD.message
     OR NEW.source IS DISTINCT FROM OLD.source
     OR NEW.consent_notice_text IS DISTINCT FROM OLD.consent_notice_text
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'only the status of an admission enquiry can be changed after it is submitted'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "admission_enquiries_status_only"
BEFORE UPDATE ON "admission_enquiries"
FOR EACH ROW EXECUTE FUNCTION "admission_enquiries_only_status_changes"();
--> statement-breakpoint
INSERT INTO "app_meta" ("key", "value") VALUES ('schema.admission_enquiries_version', '1')
ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value";
