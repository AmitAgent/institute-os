CREATE TABLE "authorised_pickups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"relationship" text NOT NULL,
	"phone" text NOT NULL,
	"valid_until" date,
	"added_by_user_id" uuid NOT NULL,
	"added_by_guardian_id" uuid,
	"revoked_at" timestamp (3) with time zone,
	"revoked_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "authorised_pickups_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "authorised_pickups_valid" CHECK (btrim("authorised_pickups"."full_name") <> '' AND char_length("authorised_pickups"."full_name") <= 120
        AND btrim("authorised_pickups"."relationship") <> '' AND char_length("authorised_pickups"."relationship") <= 60
        AND "authorised_pickups"."phone" ~ '^[0-9]{10}$'
        AND (("authorised_pickups"."revoked_at" IS NULL) = ("authorised_pickups"."revoked_by_user_id" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "pickup_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"authorised_pickup_id" uuid,
	"guardian_id" uuid,
	"collector_name" text NOT NULL,
	"refusal_reason" text,
	"recorded_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pickup_records_valid" CHECK ("pickup_records"."outcome" IN ('released', 'refused')
        AND btrim("pickup_records"."collector_name") <> '' AND char_length("pickup_records"."collector_name") <= 120
        AND NOT ("pickup_records"."authorised_pickup_id" IS NOT NULL AND "pickup_records"."guardian_id" IS NOT NULL)
        AND ("pickup_records"."outcome" <> 'released' OR
          (("pickup_records"."authorised_pickup_id" IS NOT NULL OR "pickup_records"."guardian_id" IS NOT NULL) AND "pickup_records"."refusal_reason" IS NULL))
        AND ("pickup_records"."outcome" <> 'refused' OR
          ("pickup_records"."refusal_reason" IS NOT NULL AND btrim("pickup_records"."refusal_reason") <> '' AND char_length("pickup_records"."refusal_reason") <= 300)))
);
--> statement-breakpoint
CREATE TABLE "visitor_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"visitor_name" text,
	"phone" text,
	"meeting_with" text,
	"note" text,
	"pass_number" text,
	"entered_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp (3) with time zone,
	"erased_at" timestamp (3) with time zone,
	"recorded_by_user_id" uuid NOT NULL,
	CONSTRAINT "visitor_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "visitor_entries_valid" CHECK ("visitor_entries"."purpose" IN ('meeting', 'admission_enquiry', 'delivery', 'repair_work', 'official', 'other')
        AND ("visitor_entries"."left_at" IS NULL OR "visitor_entries"."left_at" >= "visitor_entries"."entered_at")
        AND (
          ("visitor_entries"."erased_at" IS NULL AND "visitor_entries"."visitor_name" IS NOT NULL AND btrim("visitor_entries"."visitor_name") <> ''
            AND char_length("visitor_entries"."visitor_name") <= 120
            AND ("visitor_entries"."phone" IS NULL OR char_length("visitor_entries"."phone") <= 20)
            AND ("visitor_entries"."meeting_with" IS NULL OR char_length("visitor_entries"."meeting_with") <= 120)
            AND ("visitor_entries"."note" IS NULL OR char_length("visitor_entries"."note") <= 300)
            AND ("visitor_entries"."pass_number" IS NULL OR char_length("visitor_entries"."pass_number") <= 20))
          OR ("visitor_entries"."erased_at" IS NOT NULL AND "visitor_entries"."visitor_name" IS NULL AND "visitor_entries"."phone" IS NULL
            AND "visitor_entries"."meeting_with" IS NULL AND "visitor_entries"."note" IS NULL AND "visitor_entries"."pass_number" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "visitor_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"retention_days" integer DEFAULT 180 NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visitor_settings_valid" CHECK ("visitor_settings"."retention_days" BETWEEN 7 AND 730)
);
--> statement-breakpoint
ALTER TABLE "authorised_pickups" ADD CONSTRAINT "authorised_pickups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "authorised_pickups" ADD CONSTRAINT "authorised_pickups_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "authorised_pickups" ADD CONSTRAINT "authorised_pickups_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "authorised_pickups" ADD CONSTRAINT "authorised_pickups_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "authorised_pickups" ADD CONSTRAINT "authorised_pickups_guardian_fk" FOREIGN KEY ("tenant_id","added_by_guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_records" ADD CONSTRAINT "pickup_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_records" ADD CONSTRAINT "pickup_records_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_records" ADD CONSTRAINT "pickup_records_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_records" ADD CONSTRAINT "pickup_records_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_records" ADD CONSTRAINT "pickup_records_person_fk" FOREIGN KEY ("tenant_id","authorised_pickup_id") REFERENCES "public"."authorised_pickups"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_records" ADD CONSTRAINT "pickup_records_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitor_entries" ADD CONSTRAINT "visitor_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitor_entries" ADD CONSTRAINT "visitor_entries_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitor_entries" ADD CONSTRAINT "visitor_entries_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitor_settings" ADD CONSTRAINT "visitor_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitor_settings" ADD CONSTRAINT "visitor_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "authorised_pickups_student_idx" ON "authorised_pickups" USING btree ("tenant_id","student_id");--> statement-breakpoint
CREATE INDEX "pickup_records_student_idx" ON "pickup_records" USING btree ("tenant_id","student_id","created_at");--> statement-breakpoint
CREATE INDEX "visitor_entries_branch_idx" ON "visitor_entries" USING btree ("tenant_id","branch_id","entered_at");--> statement-breakpoint
-- Phase 77 (ADR-0082): hand-written rules below.
-- A visitor entry changes only by recording when they left (once) or by erasing the personal details (once).
CREATE FUNCTION visitor_entries_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'visitor entries are erased, not deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'visitor_entries_kept';
  END IF;
  IF NEW.branch_id <> OLD.branch_id OR NEW.purpose <> OLD.purpose OR NEW.entered_at <> OLD.entered_at
     OR NEW.recorded_by_user_id <> OLD.recorded_by_user_id
     OR (OLD.left_at IS NOT NULL AND NEW.left_at IS DISTINCT FROM OLD.left_at)
     OR OLD.erased_at IS NOT NULL THEN
    RAISE EXCEPTION 'a visitor entry does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'visitor_entries_frozen';
  END IF;
  IF NEW.erased_at IS NULL AND (NEW.visitor_name IS DISTINCT FROM OLD.visitor_name
     OR NEW.phone IS DISTINCT FROM OLD.phone OR NEW.meeting_with IS DISTINCT FROM OLD.meeting_with
     OR NEW.note IS DISTINCT FROM OLD.note OR NEW.pass_number IS DISTINCT FROM OLD.pass_number) THEN
    RAISE EXCEPTION 'a visitor entry does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'visitor_entries_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER visitor_entries_guard BEFORE UPDATE OR DELETE ON visitor_entries FOR EACH ROW EXECUTE FUNCTION visitor_entries_guard();
--> statement-breakpoint
-- An authorised person is only ever revoked (once); never edited or deleted, so history keeps who it was.
CREATE FUNCTION authorised_pickups_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'authorised pickup people are revoked, not deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'authorised_pickups_kept';
  END IF;
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL
     OR (to_jsonb(NEW) - 'revoked_at' - 'revoked_by_user_id') <> (to_jsonb(OLD) - 'revoked_at' - 'revoked_by_user_id') THEN
    RAISE EXCEPTION 'an authorised pickup person is only revoked'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'authorised_pickups_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER authorised_pickups_guard BEFORE UPDATE OR DELETE ON authorised_pickups FOR EACH ROW EXECUTE FUNCTION authorised_pickups_guard();
--> statement-breakpoint
-- Pickup records never change. A release names a person of the same student: an authorised person not revoked and
-- still valid, or a guardian with a verified, active link.
CREATE FUNCTION pickup_records_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'pickup records are never changed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'pickup_records_kept';
  END IF;
  IF NEW.outcome = 'released' AND NEW.authorised_pickup_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM authorised_pickups p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.authorised_pickup_id
         AND p.student_id = NEW.student_id AND p.revoked_at IS NULL
         AND (p.valid_until IS NULL OR p.valid_until >= (NEW.created_at AT TIME ZONE coalesce((SELECT s.timezone FROM tenant_settings s WHERE s.tenant_id = NEW.tenant_id), 'UTC'))::date)) THEN
    RAISE EXCEPTION 'that person is not authorised to collect this student'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'pickup_records_authorised';
  END IF;
  IF NEW.outcome = 'released' AND NEW.guardian_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM student_guardians g WHERE g.tenant_id = NEW.tenant_id AND g.guardian_id = NEW.guardian_id
         AND g.student_id = NEW.student_id AND g.verification_status = 'verified' AND g.access_status = 'active') THEN
    RAISE EXCEPTION 'that guardian is not authorised to collect this student'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'pickup_records_authorised';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER pickup_records_guard BEFORE INSERT OR UPDATE OR DELETE ON pickup_records FOR EACH ROW EXECUTE FUNCTION pickup_records_guard();
