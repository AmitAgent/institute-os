CREATE TABLE "coaching_course_subjects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coaching_course_subjects_key" UNIQUE("tenant_id","course_id","subject_id")
);
--> statement-breakpoint
ALTER TABLE "coaching_batches" DROP CONSTRAINT "coaching_batches_course_name_key";--> statement-breakpoint
ALTER TABLE "coaching_courses" DROP CONSTRAINT "coaching_courses_pair_name_key";--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_tenant_id_id_pair_key" UNIQUE("tenant_id","id","branch_program_id");--> statement-breakpoint
ALTER TABLE "coaching_courses" ADD CONSTRAINT "coaching_courses_tenant_id_id_pair_key" UNIQUE("tenant_id","id","branch_program_id");--> statement-breakpoint
ALTER TABLE "coaching_course_subjects" ADD CONSTRAINT "coaching_course_subjects_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_course_subjects" ADD CONSTRAINT "coaching_course_subjects_course_fk" FOREIGN KEY ("tenant_id","course_id","branch_program_id") REFERENCES "public"."coaching_courses"("tenant_id","id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_course_subjects" ADD CONSTRAINT "coaching_course_subjects_subject_fk" FOREIGN KEY ("tenant_id","subject_id","branch_program_id") REFERENCES "public"."subjects"("tenant_id","id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "coaching_batches_course_name_lower_key" ON "coaching_batches" USING btree ("tenant_id","course_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "coaching_courses_pair_name_lower_key" ON "coaching_courses" USING btree ("tenant_id","branch_program_id",lower("name"));--> statement-breakpoint
CREATE FUNCTION coaching_courses_require_coaching_model() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM branch_programs bp
    JOIN programs p ON p.tenant_id = bp.tenant_id AND p.id = bp.program_id
    WHERE bp.tenant_id = NEW.tenant_id
      AND bp.id = NEW.branch_program_id
      AND p.academic_model = 'coaching'
  ) THEN
    RAISE EXCEPTION 'coaching courses are only allowed under coaching programs'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'coaching_courses_coaching_model';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER coaching_courses_coaching_model
  BEFORE INSERT OR UPDATE OF branch_program_id ON coaching_courses
  FOR EACH ROW EXECUTE FUNCTION coaching_courses_require_coaching_model();
