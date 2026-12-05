-- Phase 10: student identity, guardian identity and verified links (docs/decisions/0009-student-guardian-identity.md).
-- A student is a person record with no program, branch or fee data (enrollments arrive in Phase 11). A guardian is a person
-- record, not a user account. student_guardians says "this guardian may act for this student" and grants access only when
-- verification_status = 'verified' AND access_status = 'active'. Phone numbers are NOT unique and are never a key.
-- Composite foreign keys keep a link inside one institute. Check constraints make a half-verified or half-revoked link
-- impossible: a verified link always records who, when and how; a revoked link always records who and when.
-- The trigger at the end stops an existing link being re-pointed at another student, guardian or institute.
-- Down path (not run automatically): drizzle/down/0007_students_guardians.down.sql

CREATE TABLE "guardians" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"phone" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guardians_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "guardians_full_name_valid" CHECK (btrim("guardians"."full_name") <> '' AND char_length("guardians"."full_name") <= 100),
	CONSTRAINT "guardians_phone_valid" CHECK ("guardians"."phone" ~ '^[0-9+()\-\s]{7,20}$')
);
--> statement-breakpoint
CREATE TABLE "student_guardians" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"relationship_type" text NOT NULL,
	"verification_status" text DEFAULT 'unverified' NOT NULL,
	"verification_method" text,
	"verified_by_user_id" uuid,
	"verified_at" timestamp (3) with time zone,
	"access_status" text DEFAULT 'active' NOT NULL,
	"revoked_by_user_id" uuid,
	"revoked_at" timestamp (3) with time zone,
	"is_primary_contact" boolean DEFAULT false NOT NULL,
	"may_receive_messages" boolean DEFAULT false NOT NULL,
	"permitted_access" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_guardians_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "student_guardians_tenant_student_guardian_key" UNIQUE("tenant_id","student_id","guardian_id"),
	CONSTRAINT "student_guardians_relationship_valid" CHECK ("student_guardians"."relationship_type" IN ('mother', 'father', 'grandparent', 'other_relative', 'legal_guardian')),
	CONSTRAINT "student_guardians_verification_status_valid" CHECK ("student_guardians"."verification_status" IN ('unverified', 'verified')),
	CONSTRAINT "student_guardians_verification_method_valid" CHECK ("student_guardians"."verification_method" IS NULL OR "student_guardians"."verification_method" IN ('in_person', 'document_checked', 'other')),
	CONSTRAINT "student_guardians_verification_complete" CHECK (("student_guardians"."verification_status" = 'verified'
            AND "student_guardians"."verification_method" IS NOT NULL
            AND "student_guardians"."verified_by_user_id" IS NOT NULL
            AND "student_guardians"."verified_at" IS NOT NULL)
          OR ("student_guardians"."verification_status" = 'unverified'
            AND "student_guardians"."verification_method" IS NULL
            AND "student_guardians"."verified_by_user_id" IS NULL
            AND "student_guardians"."verified_at" IS NULL)),
	CONSTRAINT "student_guardians_access_status_valid" CHECK ("student_guardians"."access_status" IN ('active', 'revoked')),
	CONSTRAINT "student_guardians_revocation_complete" CHECK (("student_guardians"."access_status" = 'revoked'
            AND "student_guardians"."revoked_by_user_id" IS NOT NULL
            AND "student_guardians"."revoked_at" IS NOT NULL)
          OR ("student_guardians"."access_status" = 'active'
            AND "student_guardians"."revoked_by_user_id" IS NULL
            AND "student_guardians"."revoked_at" IS NULL)),
	CONSTRAINT "student_guardians_permitted_access_valid" CHECK ("student_guardians"."permitted_access" <@ ARRAY['attendance', 'fees', 'results', 'homework', 'notices']::text[])
);
--> statement-breakpoint
CREATE TABLE "students" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"date_of_birth" date,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "students_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "students_full_name_valid" CHECK (btrim("students"."full_name") <> '' AND char_length("students"."full_name") <= 100),
	CONSTRAINT "students_date_of_birth_valid" CHECK ("students"."date_of_birth" IS NULL OR "students"."date_of_birth" >= DATE '1990-01-01')
);
--> statement-breakpoint
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_tenant_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_tenant_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "guardians_tenant_name_idx" ON "guardians" USING btree ("tenant_id","full_name");--> statement-breakpoint
CREATE INDEX "student_guardians_tenant_guardian_idx" ON "student_guardians" USING btree ("tenant_id","guardian_id");--> statement-breakpoint
CREATE INDEX "student_guardians_tenant_student_idx" ON "student_guardians" USING btree ("tenant_id","student_id");--> statement-breakpoint
CREATE INDEX "students_tenant_name_idx" ON "students" USING btree ("tenant_id","full_name");
--> statement-breakpoint
CREATE TRIGGER "students_set_updated_at"
BEFORE UPDATE ON "students"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "guardians_set_updated_at"
BEFORE UPDATE ON "guardians"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "student_guardians_set_updated_at"
BEFORE UPDATE ON "student_guardians"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE FUNCTION "student_guardians_identity_is_fixed"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.student_id IS DISTINCT FROM OLD.student_id
     OR NEW.guardian_id IS DISTINCT FROM OLD.guardian_id THEN
    RAISE EXCEPTION 'a student-guardian link cannot be moved to another student, guardian or institute'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "student_guardians_identity_fixed"
BEFORE UPDATE ON "student_guardians"
FOR EACH ROW EXECUTE FUNCTION "student_guardians_identity_is_fixed"();
--> statement-breakpoint
INSERT INTO "app_meta" ("key", "value") VALUES ('schema.students_version', '1')
ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value";
