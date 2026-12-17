CREATE TABLE "report_card_remarks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_id" uuid,
	"examination_id" uuid,
	"enrollment_id" uuid NOT NULL,
	"remark" text NOT NULL,
	"written_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_card_remarks_values_valid" CHECK (("report_card_remarks"."template_id" IS NULL) <> ("report_card_remarks"."examination_id" IS NULL)
        AND char_length(btrim("report_card_remarks"."remark")) BETWEEN 1 AND 400)
);
--> statement-breakpoint
CREATE TABLE "report_card_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"examination_ids" uuid[] NOT NULL,
	"remarks_enabled" boolean DEFAULT true NOT NULL,
	"attendance_from" date,
	"attendance_to" date,
	"archived_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_card_templates_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "report_card_templates_values_valid" CHECK (btrim("report_card_templates"."name") = "report_card_templates"."name" AND char_length("report_card_templates"."name") BETWEEN 1 AND 80
        AND cardinality("report_card_templates"."examination_ids") BETWEEN 1 AND 12
        AND (("report_card_templates"."attendance_from" IS NULL) = ("report_card_templates"."attendance_to" IS NULL))
        AND ("report_card_templates"."attendance_from" IS NULL OR "report_card_templates"."attendance_from" <= "report_card_templates"."attendance_to"))
);
--> statement-breakpoint
CREATE TABLE "report_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_id" uuid,
	"examination_id" uuid,
	"enrollment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"branch_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"file_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"publication_ids" uuid[] NOT NULL,
	"remark" text,
	"generated_by_user_id" uuid NOT NULL,
	"generated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_cards_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "report_cards_values_valid" CHECK (("report_cards"."template_id" IS NULL) <> ("report_cards"."examination_id" IS NULL)
        AND ("report_cards"."section_id" IS NULL) <> ("report_cards"."batch_id" IS NULL)
        AND "report_cards"."version" >= 1
        AND cardinality("report_cards"."publication_ids") >= 1
        AND "report_cards"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "stored_files" DROP CONSTRAINT "stored_files_purpose_valid";--> statement-breakpoint
ALTER TABLE "report_card_remarks" ADD CONSTRAINT "report_card_remarks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_card_remarks" ADD CONSTRAINT "report_card_remarks_written_by_user_id_users_id_fk" FOREIGN KEY ("written_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_card_remarks" ADD CONSTRAINT "report_card_remarks_template_fk" FOREIGN KEY ("tenant_id","template_id") REFERENCES "public"."report_card_templates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_card_remarks" ADD CONSTRAINT "report_card_remarks_examination_fk" FOREIGN KEY ("tenant_id","examination_id") REFERENCES "public"."examinations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_card_remarks" ADD CONSTRAINT "report_card_remarks_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_card_templates" ADD CONSTRAINT "report_card_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_card_templates" ADD CONSTRAINT "report_card_templates_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_card_templates" ADD CONSTRAINT "report_card_templates_pair_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_generated_by_user_id_users_id_fk" FOREIGN KEY ("generated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_template_fk" FOREIGN KEY ("tenant_id","template_id") REFERENCES "public"."report_card_templates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_examination_fk" FOREIGN KEY ("tenant_id","examination_id") REFERENCES "public"."examinations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "public"."stored_files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "report_card_remarks_key" ON "report_card_remarks" USING btree ("tenant_id",coalesce("template_id", "examination_id"),"enrollment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "report_card_templates_name_key" ON "report_card_templates" USING btree ("tenant_id","branch_program_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "report_cards_version_key" ON "report_cards" USING btree ("tenant_id",coalesce("template_id", "examination_id"),"enrollment_id","version");--> statement-breakpoint
CREATE INDEX "report_cards_student_idx" ON "report_cards" USING btree ("tenant_id","student_id");--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_purpose_valid" CHECK ("stored_files"."purpose" IN ('homework', 'resource', 'task', 'report_card'));--> statement-breakpoint
-- Phase 41 (ADR-0049): a generated report card is never changed or deleted; a new version is added instead.
CREATE FUNCTION report_cards_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'report cards are never changed or deleted: generate a new version'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'report_cards_frozen';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER report_cards_frozen BEFORE UPDATE OR DELETE ON report_cards FOR EACH ROW EXECUTE FUNCTION report_cards_frozen();--> statement-breakpoint
-- A card's version must follow the previous one and its file must be a report card file of the same institute.
CREATE FUNCTION report_cards_insert_guard() RETURNS trigger AS $$
DECLARE
  latest integer;
BEGIN
  SELECT max(version) INTO latest FROM report_cards
   WHERE tenant_id = NEW.tenant_id AND enrollment_id = NEW.enrollment_id
     AND coalesce(template_id, examination_id) = coalesce(NEW.template_id, NEW.examination_id);
  IF NEW.version <> coalesce(latest, 0) + 1 THEN
    RAISE EXCEPTION 'report card versions follow one another'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_cards_version_order';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM stored_files
                  WHERE tenant_id = NEW.tenant_id AND id = NEW.file_id AND purpose = 'report_card') THEN
    RAISE EXCEPTION 'a report card must point to a report card file'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_cards_file_purpose';
  END IF;
  -- Only published results: every result version printed must be current, of this enrollment.
  IF EXISTS (SELECT 1 FROM unnest(NEW.publication_ids) AS p(id)
              WHERE NOT EXISTS (
                SELECT 1 FROM result_publications rp
                  JOIN result_publication_students rps
                    ON rps.tenant_id = rp.tenant_id AND rps.publication_id = rp.id
                 WHERE rp.tenant_id = NEW.tenant_id AND rp.id = p.id
                   AND rp.status IN ('published', 'corrected')
                   AND rps.enrollment_id = NEW.enrollment_id)) THEN
    RAISE EXCEPTION 'a report card is made only from current published results'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_cards_published_only';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER report_cards_insert_guard BEFORE INSERT ON report_cards FOR EACH ROW EXECUTE FUNCTION report_cards_insert_guard();--> statement-breakpoint
-- A remark keeps its card and student; a template keeps its program and branch, and is archived, never deleted.
CREATE FUNCTION report_card_remarks_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.template_id IS DISTINCT FROM OLD.template_id
     OR NEW.examination_id IS DISTINCT FROM OLD.examination_id OR NEW.enrollment_id IS DISTINCT FROM OLD.enrollment_id THEN
    RAISE EXCEPTION 'a remark keeps its card and student'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_card_remarks_identity';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER report_card_remarks_guard BEFORE UPDATE ON report_card_remarks FOR EACH ROW EXECUTE FUNCTION report_card_remarks_guard();--> statement-breakpoint
CREATE TRIGGER report_card_remarks_set_updated_at BEFORE UPDATE ON report_card_remarks FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION report_card_templates_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'report card templates are archived, never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_card_templates_no_delete';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.branch_program_id IS DISTINCT FROM OLD.branch_program_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id THEN
    RAISE EXCEPTION 'a report card template keeps its program and branch'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_card_templates_identity';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER report_card_templates_guard BEFORE UPDATE OR DELETE ON report_card_templates FOR EACH ROW EXECUTE FUNCTION report_card_templates_guard();--> statement-breakpoint
CREATE TRIGGER report_card_templates_set_updated_at BEFORE UPDATE ON report_card_templates FOR EACH ROW EXECUTE FUNCTION set_updated_at();
