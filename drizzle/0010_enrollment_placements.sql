-- Phase 12 (part B): placing a school enrollment in an academic year, class and section
-- (docs/decisions/0012-enrollment-placement.md).
-- A placement is a row in time: moving a student ends the current row and adds a new one, so the table is also the history.
-- At most one CURRENT row per enrollment per academic year (partial unique index). Composite keys make the database prove that
-- the enrollment, class and section share one branch-program pair and branch, that the section belongs to that class and year,
-- and (through the class trigger from 0009) that the program is school-style. Triggers refuse placing an enrollment that is not
-- active, refuse any edit except ending a current row, and refuse delete and truncate. Archiving a class, section or year never
-- touches a placement. Down path (not run automatically): drizzle/down/0010_enrollment_placements.down.sql

ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_tenant_id_pair_branch_key" UNIQUE("tenant_id","id","branch_program_id","branch_id");
--> statement-breakpoint
CREATE TABLE "enrollment_placements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"academic_year_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"placed_by_user_id" uuid NOT NULL,
	"placed_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"reason" text,
	"ended_at" timestamp (3) with time zone,
	"ended_by_user_id" uuid,
	"ended_reason" text,
	CONSTRAINT "enrollment_placements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "enrollment_placements_ended_consistent" CHECK (("enrollment_placements"."ended_at" IS NULL) = ("enrollment_placements"."ended_by_user_id" IS NULL)
          AND ("enrollment_placements"."ended_at" IS NOT NULL OR "enrollment_placements"."ended_reason" IS NULL)
          AND ("enrollment_placements"."ended_at" IS NULL OR "enrollment_placements"."ended_at" >= "enrollment_placements"."placed_at")),
	CONSTRAINT "enrollment_placements_reason_length" CHECK (("enrollment_placements"."reason" IS NULL OR char_length("enrollment_placements"."reason") BETWEEN 3 AND 200)
          AND ("enrollment_placements"."ended_reason" IS NULL OR char_length("enrollment_placements"."ended_reason") BETWEEN 3 AND 200))
);
--> statement-breakpoint
ALTER TABLE "enrollment_placements" ADD CONSTRAINT "enrollment_placements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_placements" ADD CONSTRAINT "enrollment_placements_placed_by_user_id_users_id_fk" FOREIGN KEY ("placed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_placements" ADD CONSTRAINT "enrollment_placements_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_placements" ADD CONSTRAINT "enrollment_placements_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id","branch_program_id","branch_id") REFERENCES "public"."student_enrollments"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_placements" ADD CONSTRAINT "enrollment_placements_class_fk" FOREIGN KEY ("tenant_id","class_id","branch_program_id","branch_id") REFERENCES "public"."school_classes"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_placements" ADD CONSTRAINT "enrollment_placements_section_fk" FOREIGN KEY ("tenant_id","section_id","class_id","academic_year_id") REFERENCES "public"."school_sections"("tenant_id","id","class_id","academic_year_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_placements" ADD CONSTRAINT "enrollment_placements_academic_year_fk" FOREIGN KEY ("tenant_id","academic_year_id") REFERENCES "public"."academic_years"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "enrollment_placements_one_current_key" ON "enrollment_placements" USING btree ("tenant_id","enrollment_id","academic_year_id") WHERE "enrollment_placements"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "enrollment_placements_tenant_enrollment_idx" ON "enrollment_placements" USING btree ("tenant_id","enrollment_id","placed_at");--> statement-breakpoint
CREATE INDEX "enrollment_placements_current_section_idx" ON "enrollment_placements" USING btree ("tenant_id","section_id") WHERE "enrollment_placements"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "enrollment_placements_tenant_branch_idx" ON "enrollment_placements" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
CREATE FUNCTION "enrollment_placements_check_new"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.ended_at IS NOT NULL OR NEW.ended_by_user_id IS NOT NULL OR NEW.ended_reason IS NOT NULL THEN
    RAISE EXCEPTION 'a placement is created as the current one; it is ended later'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "student_enrollments" e
    WHERE e."tenant_id" = NEW.tenant_id AND e."id" = NEW.enrollment_id AND e."status" = 'active'
  ) THEN
    RAISE EXCEPTION 'only an active enrollment can be placed in a class and section'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'enrollment_placements_enrollment_active';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "enrollment_placements_check_new_row"
BEFORE INSERT ON "enrollment_placements"
FOR EACH ROW EXECUTE FUNCTION "enrollment_placements_check_new"();
--> statement-breakpoint
CREATE FUNCTION "enrollment_placements_only_end"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL
     OR NEW.ended_at IS NULL
     OR NEW.ended_by_user_id IS NULL
     OR (NEW.id, NEW.tenant_id, NEW.enrollment_id, NEW.branch_program_id, NEW.branch_id, NEW.academic_year_id,
         NEW.class_id, NEW.section_id, NEW.placed_by_user_id, NEW.placed_at, NEW.reason)
        IS DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.enrollment_id, OLD.branch_program_id, OLD.branch_id, OLD.academic_year_id,
         OLD.class_id, OLD.section_id, OLD.placed_by_user_id, OLD.placed_at, OLD.reason) THEN
    RAISE EXCEPTION 'a placement can only be ended once; nothing else about it changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "enrollment_placements_only_end_row"
BEFORE UPDATE ON "enrollment_placements"
FOR EACH ROW EXECUTE FUNCTION "enrollment_placements_only_end"();
--> statement-breakpoint
CREATE FUNCTION "enrollment_placements_reject_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'placements are history and are never deleted: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "enrollment_placements_no_delete"
BEFORE DELETE ON "enrollment_placements"
FOR EACH ROW EXECUTE FUNCTION "enrollment_placements_reject_delete"();
--> statement-breakpoint
CREATE TRIGGER "enrollment_placements_no_truncate"
BEFORE TRUNCATE ON "enrollment_placements"
FOR EACH STATEMENT EXECUTE FUNCTION "enrollment_placements_reject_delete"();
--> statement-breakpoint
INSERT INTO "app_meta" ("key", "value") VALUES ('schema.school_academics_version', '2')
ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value";
