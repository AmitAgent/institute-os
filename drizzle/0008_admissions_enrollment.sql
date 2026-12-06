-- Phase 11: admissions applications, document checklist, enrollments, enrollment history and admission numbers
-- (docs/decisions/0010-admissions-enrollment.md).
-- An application is a request for one place; it is NOT a student. A student identity is created (or an existing one chosen)
-- only when the application is activated, and only after a person has reviewed possible duplicates (duplicate_review_status).
-- An enrollment is one student in one branch-program pair. There is deliberately NO unique key on (student, pair): a student
-- may hold a school and a coaching enrollment, each with its own id, so later fee and attendance ledgers never merge.
-- Composite foreign keys keep every row inside one institute, and (tenant, branch_program, branch) proves an application's or
-- enrollment's branch matches its pair's branch. Admission numbers are issued by an atomic counter and stored on the student.
-- enrollment_history is append-only (triggers below). Down path (not run automatically): drizzle/down/0008_admissions_enrollment.down.sql

CREATE TABLE "admission_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enquiry_id" uuid,
	"applicant_name" text NOT NULL,
	"date_of_birth" date,
	"guardian_name" text NOT NULL,
	"guardian_phone" text NOT NULL,
	"branch_id" uuid,
	"branch_program_id" uuid,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"decided_by_user_id" uuid,
	"decided_at" timestamp (3) with time zone,
	"decision_reason" text,
	"duplicate_review_status" text DEFAULT 'pending' NOT NULL,
	"student_id" uuid,
	"duplicate_reviewed_by_user_id" uuid,
	"duplicate_reviewed_at" timestamp (3) with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admission_applications_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "admission_applications_tenant_enquiry_key" UNIQUE("tenant_id","enquiry_id"),
	CONSTRAINT "admission_applications_applicant_name_valid" CHECK (btrim("admission_applications"."applicant_name") <> '' AND char_length("admission_applications"."applicant_name") <= 100),
	CONSTRAINT "admission_applications_guardian_name_valid" CHECK (btrim("admission_applications"."guardian_name") <> '' AND char_length("admission_applications"."guardian_name") <= 100),
	CONSTRAINT "admission_applications_guardian_phone_valid" CHECK ("admission_applications"."guardian_phone" ~ '^[0-9+()\-\s]{7,20}$'),
	CONSTRAINT "admission_applications_date_of_birth_valid" CHECK ("admission_applications"."date_of_birth" IS NULL OR "admission_applications"."date_of_birth" >= DATE '1990-01-01'),
	CONSTRAINT "admission_applications_status_valid" CHECK ("admission_applications"."status" IN ('in_progress', 'pending_approval', 'approved', 'enrolled', 'rejected', 'withdrawn')),
	CONSTRAINT "admission_applications_review_status_valid" CHECK ("admission_applications"."duplicate_review_status" IN ('pending', 'confirmed_new', 'linked_existing')),
	CONSTRAINT "admission_applications_pair_needs_branch" CHECK ("admission_applications"."branch_program_id" IS NULL OR "admission_applications"."branch_id" IS NOT NULL),
	CONSTRAINT "admission_applications_decision_complete" CHECK (("admission_applications"."status" IN ('in_progress', 'pending_approval')
            AND "admission_applications"."decided_by_user_id" IS NULL AND "admission_applications"."decided_at" IS NULL)
          OR ("admission_applications"."status" IN ('approved', 'enrolled', 'rejected')
            AND "admission_applications"."decided_by_user_id" IS NOT NULL AND "admission_applications"."decided_at" IS NOT NULL)
          OR "admission_applications"."status" = 'withdrawn'),
	CONSTRAINT "admission_applications_reason_when_closed" CHECK (("admission_applications"."status" NOT IN ('rejected', 'withdrawn') OR "admission_applications"."decision_reason" IS NOT NULL)
          AND ("admission_applications"."decision_reason" IS NULL OR char_length("admission_applications"."decision_reason") BETWEEN 3 AND 200)),
	CONSTRAINT "admission_applications_review_complete" CHECK (("admission_applications"."duplicate_review_status" = 'pending'
            AND "admission_applications"."student_id" IS NULL
            AND "admission_applications"."duplicate_reviewed_by_user_id" IS NULL AND "admission_applications"."duplicate_reviewed_at" IS NULL)
          OR ("admission_applications"."duplicate_review_status" = 'confirmed_new'
            AND "admission_applications"."duplicate_reviewed_by_user_id" IS NOT NULL AND "admission_applications"."duplicate_reviewed_at" IS NOT NULL)
          OR ("admission_applications"."duplicate_review_status" = 'linked_existing'
            AND "admission_applications"."student_id" IS NOT NULL
            AND "admission_applications"."duplicate_reviewed_by_user_id" IS NOT NULL AND "admission_applications"."duplicate_reviewed_at" IS NOT NULL)),
	CONSTRAINT "admission_applications_ready_when_submitted" CHECK ("admission_applications"."status" IN ('in_progress', 'rejected', 'withdrawn')
          OR ("admission_applications"."branch_program_id" IS NOT NULL AND "admission_applications"."duplicate_review_status" <> 'pending'))
);
--> statement-breakpoint
CREATE TABLE "admission_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"document_type" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"verified_by_user_id" uuid,
	"verified_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admission_documents_tenant_application_type_key" UNIQUE("tenant_id","application_id","document_type"),
	CONSTRAINT "admission_documents_type_valid" CHECK ("admission_documents"."document_type" IN ('birth_certificate', 'previous_marksheet', 'transfer_certificate', 'passport_photo', 'address_proof')),
	CONSTRAINT "admission_documents_status_valid" CHECK ("admission_documents"."status" IN ('pending', 'received', 'verified', 'waived')),
	CONSTRAINT "admission_documents_verification_complete" CHECK (("admission_documents"."status" = 'verified'
            AND "admission_documents"."verified_by_user_id" IS NOT NULL AND "admission_documents"."verified_at" IS NOT NULL)
          OR ("admission_documents"."status" <> 'verified'
            AND "admission_documents"."verified_by_user_id" IS NULL AND "admission_documents"."verified_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "admission_number_counters" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"last_number" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admission_number_counters_not_negative" CHECK ("admission_number_counters"."last_number" >= 0)
);
--> statement-breakpoint
CREATE TABLE "enrollment_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"changed_by_user_id" uuid NOT NULL,
	"reason" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrollment_history_status_valid" CHECK ("enrollment_history"."to_status" IN ('active', 'withdrawn', 'completed')
          AND ("enrollment_history"."from_status" IS NULL OR "enrollment_history"."from_status" IN ('active', 'withdrawn', 'completed'))),
	CONSTRAINT "enrollment_history_reason_length" CHECK ("enrollment_history"."reason" IS NULL OR char_length("enrollment_history"."reason") BETWEEN 3 AND 200)
);
--> statement-breakpoint
CREATE TABLE "student_enrollments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"application_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"activated_by_user_id" uuid NOT NULL,
	"activated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_enrollments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "student_enrollments_tenant_application_key" UNIQUE("tenant_id","application_id"),
	CONSTRAINT "student_enrollments_status_valid" CHECK ("student_enrollments"."status" IN ('active', 'withdrawn', 'completed'))
);
--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "admission_approval_required" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "admission_number" text;--> statement-breakpoint
ALTER TABLE "branch_programs" ADD CONSTRAINT "branch_programs_tenant_id_id_branch_key" UNIQUE("tenant_id","id","branch_id");--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_tenant_admission_number_key" UNIQUE("tenant_id","admission_number");--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_admission_number_valid" CHECK ("students"."admission_number" IS NULL OR (btrim("students"."admission_number") <> '' AND char_length("students"."admission_number") <= 32));--> statement-breakpoint
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_duplicate_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("duplicate_reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_tenant_enquiry_fk" FOREIGN KEY ("tenant_id","enquiry_id") REFERENCES "public"."admission_enquiries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_tenant_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_pair_branch_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_tenant_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_documents" ADD CONSTRAINT "admission_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_documents" ADD CONSTRAINT "admission_documents_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_documents" ADD CONSTRAINT "admission_documents_tenant_application_fk" FOREIGN KEY ("tenant_id","application_id") REFERENCES "public"."admission_applications"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admission_number_counters" ADD CONSTRAINT "admission_number_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_history" ADD CONSTRAINT "enrollment_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_history" ADD CONSTRAINT "enrollment_history_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_history" ADD CONSTRAINT "enrollment_history_tenant_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_activated_by_user_id_users_id_fk" FOREIGN KEY ("activated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_tenant_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_pair_branch_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_tenant_application_fk" FOREIGN KEY ("tenant_id","application_id") REFERENCES "public"."admission_applications"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admission_applications_tenant_status_created_idx" ON "admission_applications" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
CREATE INDEX "admission_applications_tenant_branch_idx" ON "admission_applications" USING btree ("tenant_id","branch_id");--> statement-breakpoint
CREATE INDEX "admission_documents_tenant_application_idx" ON "admission_documents" USING btree ("tenant_id","application_id");--> statement-breakpoint
CREATE INDEX "enrollment_history_tenant_enrollment_idx" ON "enrollment_history" USING btree ("tenant_id","enrollment_id","created_at");--> statement-breakpoint
CREATE INDEX "student_enrollments_tenant_student_idx" ON "student_enrollments" USING btree ("tenant_id","student_id");--> statement-breakpoint
CREATE INDEX "student_enrollments_tenant_branch_status_idx" ON "student_enrollments" USING btree ("tenant_id","branch_id","status");
--> statement-breakpoint
CREATE TRIGGER "admission_applications_set_updated_at"
BEFORE UPDATE ON "admission_applications"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "admission_documents_set_updated_at"
BEFORE UPDATE ON "admission_documents"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "student_enrollments_set_updated_at"
BEFORE UPDATE ON "student_enrollments"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "admission_number_counters_set_updated_at"
BEFORE UPDATE ON "admission_number_counters"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE FUNCTION "students_admission_number_is_fixed"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.admission_number IS NOT NULL AND NEW.admission_number IS DISTINCT FROM OLD.admission_number THEN
    RAISE EXCEPTION 'an admission number, once issued, cannot be changed or removed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "students_admission_number_fixed"
BEFORE UPDATE ON "students"
FOR EACH ROW EXECUTE FUNCTION "students_admission_number_is_fixed"();
--> statement-breakpoint
CREATE FUNCTION "admission_applications_identity_is_fixed"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.enquiry_id IS DISTINCT FROM OLD.enquiry_id THEN
    RAISE EXCEPTION 'an application cannot be moved to another institute or enquiry'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "admission_applications_identity_fixed"
BEFORE UPDATE ON "admission_applications"
FOR EACH ROW EXECUTE FUNCTION "admission_applications_identity_is_fixed"();
--> statement-breakpoint
CREATE FUNCTION "student_enrollments_identity_is_fixed"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.student_id IS DISTINCT FROM OLD.student_id
     OR NEW.branch_program_id IS DISTINCT FROM OLD.branch_program_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.application_id IS DISTINCT FROM OLD.application_id
     OR NEW.activated_by_user_id IS DISTINCT FROM OLD.activated_by_user_id
     OR NEW.activated_at IS DISTINCT FROM OLD.activated_at THEN
    RAISE EXCEPTION 'an enrollment cannot be moved to another student, branch-program or institute; only its status changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "student_enrollments_identity_fixed"
BEFORE UPDATE ON "student_enrollments"
FOR EACH ROW EXECUTE FUNCTION "student_enrollments_identity_is_fixed"();
--> statement-breakpoint
CREATE FUNCTION "enrollment_history_reject_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'enrollment_history is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "enrollment_history_no_update_delete"
BEFORE UPDATE OR DELETE ON "enrollment_history"
FOR EACH ROW EXECUTE FUNCTION "enrollment_history_reject_change"();
--> statement-breakpoint
CREATE TRIGGER "enrollment_history_no_truncate"
BEFORE TRUNCATE ON "enrollment_history"
FOR EACH STATEMENT EXECUTE FUNCTION "enrollment_history_reject_change"();
--> statement-breakpoint
INSERT INTO "app_meta" ("key", "value") VALUES ('schema.enrollment_version', '1')
ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value";
