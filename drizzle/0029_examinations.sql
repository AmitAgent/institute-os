CREATE TABLE "examination_subjects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"examination_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"max_marks" numeric(6, 2) NOT NULL,
	"pass_marks" numeric(6, 2),
	"held_on" date,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "examination_subjects_subject_key" UNIQUE("tenant_id","examination_id","subject_id"),
	CONSTRAINT "examination_subjects_tenant_id_pair_branch_key" UNIQUE("tenant_id","id","branch_program_id","branch_id"),
	CONSTRAINT "examination_subjects_marks_valid" CHECK ("examination_subjects"."max_marks" > 0 AND "examination_subjects"."max_marks" <= 1000
        AND ("examination_subjects"."pass_marks" IS NULL OR ("examination_subjects"."pass_marks" > 0 AND "examination_subjects"."pass_marks" <= "examination_subjects"."max_marks")))
);
--> statement-breakpoint
CREATE TABLE "examinations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"category" text NOT NULL,
	"name" text NOT NULL,
	"academic_year_id" uuid,
	"class_id" uuid,
	"course_id" uuid,
	"batch_id" uuid,
	"grade_scale_id" uuid NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"archived_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "examinations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "examinations_tenant_id_pair_branch_key" UNIQUE("tenant_id","id","branch_program_id","branch_id"),
	CONSTRAINT "examinations_shape" CHECK (("examinations"."kind" = 'school' AND "examinations"."category" IN ('unit_test', 'term', 'half_yearly', 'annual', 'pre_board')
        AND "examinations"."class_id" IS NOT NULL AND "examinations"."academic_year_id" IS NOT NULL AND "examinations"."course_id" IS NULL AND "examinations"."batch_id" IS NULL)
      OR ("examinations"."kind" = 'coaching' AND "examinations"."category" IN ('chapter_test', 'weekly_test', 'mock_test', 'full_syllabus')
        AND "examinations"."course_id" IS NOT NULL AND "examinations"."batch_id" IS NOT NULL AND "examinations"."class_id" IS NULL AND "examinations"."academic_year_id" IS NULL)),
	CONSTRAINT "examinations_name_valid" CHECK (btrim("examinations"."name") = "examinations"."name" AND char_length("examinations"."name") BETWEEN 1 AND 120),
	CONSTRAINT "examinations_dates_valid" CHECK ("examinations"."starts_on" IS NULL OR "examinations"."ends_on" IS NULL OR "examinations"."starts_on" <= "examinations"."ends_on")
);
--> statement-breakpoint
CREATE TABLE "grade_scale_bands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"scale_id" uuid NOT NULL,
	"min_percent" numeric(5, 2) NOT NULL,
	"grade" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grade_scale_bands_min_key" UNIQUE("tenant_id","scale_id","min_percent"),
	CONSTRAINT "grade_scale_bands_grade_key" UNIQUE("tenant_id","scale_id","grade"),
	CONSTRAINT "grade_scale_bands_min_valid" CHECK ("grade_scale_bands"."min_percent" >= 0 AND "grade_scale_bands"."min_percent" <= 100),
	CONSTRAINT "grade_scale_bands_grade_valid" CHECK (btrim("grade_scale_bands"."grade") = "grade_scale_bands"."grade" AND char_length("grade_scale_bands"."grade") BETWEEN 1 AND 10)
);
--> statement-breakpoint
CREATE TABLE "grade_scales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"pass_percent" numeric(5, 2) NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grade_scales_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "grade_scales_name_valid" CHECK (btrim("grade_scales"."name") = "grade_scales"."name" AND char_length("grade_scales"."name") BETWEEN 1 AND 80),
	CONSTRAINT "grade_scales_pass_percent_valid" CHECK ("grade_scales"."pass_percent" > 0 AND "grade_scales"."pass_percent" <= 100)
);
--> statement-breakpoint
ALTER TABLE "examination_subjects" ADD CONSTRAINT "examination_subjects_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "examination_subjects" ADD CONSTRAINT "examination_subjects_examination_fk" FOREIGN KEY ("tenant_id","examination_id","branch_program_id","branch_id") REFERENCES "public"."examinations"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "examination_subjects" ADD CONSTRAINT "examination_subjects_subject_fk" FOREIGN KEY ("tenant_id","subject_id","branch_program_id") REFERENCES "public"."subjects"("tenant_id","id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_class_fk" FOREIGN KEY ("tenant_id","class_id","branch_program_id","branch_id") REFERENCES "public"."school_classes"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_year_fk" FOREIGN KEY ("tenant_id","academic_year_id") REFERENCES "public"."academic_years"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_course_fk" FOREIGN KEY ("tenant_id","course_id","branch_program_id","branch_id") REFERENCES "public"."coaching_courses"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_batch_fk" FOREIGN KEY ("tenant_id","batch_id","course_id") REFERENCES "public"."coaching_batches"("tenant_id","id","course_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_scale_fk" FOREIGN KEY ("tenant_id","grade_scale_id") REFERENCES "public"."grade_scales"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_scale_bands" ADD CONSTRAINT "grade_scale_bands_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_scale_bands" ADD CONSTRAINT "grade_scale_bands_scale_fk" FOREIGN KEY ("tenant_id","scale_id") REFERENCES "public"."grade_scales"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_scales" ADD CONSTRAINT "grade_scales_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_scales" ADD CONSTRAINT "grade_scales_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "examinations_tenant_branch_idx" ON "examinations" USING btree ("tenant_id","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "grade_scales_tenant_name_lower_key" ON "grade_scales" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
-- Phase 22A.1 (ADR-0029). Down path (not run automatically): drizzle/down/0029_examinations.down.sql
CREATE TRIGGER grade_scales_set_updated_at BEFORE UPDATE ON grade_scales FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER examinations_set_updated_at BEFORE UPDATE ON examinations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER examination_subjects_set_updated_at BEFORE UPDATE ON examination_subjects FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION grade_scale_in_use(p_tenant uuid, p_scale uuid) RETURNS boolean AS $$
  SELECT EXISTS (SELECT 1 FROM examinations e WHERE e.tenant_id = p_tenant AND e.grade_scale_id = p_scale);
$$ LANGUAGE sql STABLE;
--> statement-breakpoint
CREATE FUNCTION grade_scale_bands_guard() RETURNS trigger AS $$
DECLARE
  target grade_scale_bands;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a grade band is replaced, not edited'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'grade_scale_bands_frozen';
  END IF;
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  -- FOR UPDATE on the scale: an examination choosing this scale waits for the band change, and the other way round.
  PERFORM 1 FROM grade_scales s WHERE s.tenant_id = target.tenant_id AND s.id = target.scale_id FOR UPDATE;
  IF grade_scale_in_use(target.tenant_id, target.scale_id) THEN
    RAISE EXCEPTION 'the bands of a grade scale in use cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'grade_scale_bands_frozen';
  END IF;
  RETURN target;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER grade_scale_bands_guard BEFORE INSERT OR UPDATE OR DELETE ON grade_scale_bands FOR EACH ROW EXECUTE FUNCTION grade_scale_bands_guard();
--> statement-breakpoint
CREATE FUNCTION grade_scales_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.pass_percent IS DISTINCT FROM OLD.pass_percent AND grade_scale_in_use(OLD.tenant_id, OLD.id) THEN
    RAISE EXCEPTION 'the pass percentage of a grade scale in use cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'grade_scales_in_use_frozen';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'a grade scale cannot move' USING ERRCODE = 'check_violation', CONSTRAINT = 'grade_scales_in_use_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER grade_scales_guard BEFORE UPDATE ON grade_scales FOR EACH ROW EXECUTE FUNCTION grade_scales_guard();
--> statement-breakpoint
CREATE FUNCTION examinations_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.grade_scale_id IS DISTINCT FROM OLD.grade_scale_id THEN
    PERFORM 1 FROM grade_scales s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.grade_scale_id FOR SHARE;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.kind, NEW.branch_program_id, NEW.branch_id, NEW.academic_year_id,
      NEW.class_id, NEW.course_id, NEW.batch_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.kind, OLD.branch_program_id, OLD.branch_id, OLD.academic_year_id,
      OLD.class_id, OLD.course_id, OLD.batch_id) THEN
    RAISE EXCEPTION 'the kind, class or batch of an examination cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'examinations_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER examinations_guard BEFORE INSERT OR UPDATE ON examinations FOR EACH ROW EXECUTE FUNCTION examinations_guard();
--> statement-breakpoint
CREATE FUNCTION examinations_never_deleted() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'an examination is archived, never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'examinations_never_deleted';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER examinations_no_delete BEFORE DELETE ON examinations FOR EACH ROW EXECUTE FUNCTION examinations_never_deleted();
--> statement-breakpoint
CREATE FUNCTION examination_subjects_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.tenant_id, NEW.examination_id, NEW.subject_id, NEW.branch_program_id, NEW.branch_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.examination_id, OLD.subject_id, OLD.branch_program_id, OLD.branch_id) THEN
    RAISE EXCEPTION 'a paper cannot move to another examination or subject'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'examination_subjects_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER examination_subjects_guard BEFORE UPDATE ON examination_subjects FOR EACH ROW EXECUTE FUNCTION examination_subjects_guard();
