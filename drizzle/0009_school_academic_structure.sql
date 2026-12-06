-- Phase 12 (part A): school academic structure - academic years, classes, sections and subjects
-- (docs/decisions/0011-school-academic-structure.md).
-- Years belong to the institute. Classes and subjects belong to one branch-program pair; sections belong to one class in one
-- academic year. Composite foreign keys keep every row inside one institute, and (tenant, branch_program, branch) proves the
-- stored branch is the pair's branch. Names are unique ignoring case. Classes are refused under a program whose academic model
-- is not 'school' (trigger below); subjects may sit under any pair because coaching has subjects too (README 8.2).
-- Nothing here is deleted by the application: rows are archived. Placement of an enrollment into a year, class and section is
-- part B and adds its own table. Down path (not run automatically): drizzle/down/0009_school_academic_structure.down.sql

CREATE TABLE "academic_years" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "academic_years_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "academic_years_name_valid" CHECK (btrim("academic_years"."name") <> '' AND char_length("academic_years"."name") <= 50),
	CONSTRAINT "academic_years_dates_valid" CHECK ("academic_years"."ends_on" > "academic_years"."starts_on"
          AND "academic_years"."starts_on" >= DATE '2000-01-01'
          AND "academic_years"."ends_on" - "academic_years"."starts_on" <= 400)
);
--> statement-breakpoint
CREATE TABLE "school_classes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "school_classes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "school_classes_tenant_id_pair_branch_key" UNIQUE("tenant_id","id","branch_program_id","branch_id"),
	CONSTRAINT "school_classes_name_valid" CHECK (btrim("school_classes"."name") <> '' AND char_length("school_classes"."name") <= 50),
	CONSTRAINT "school_classes_sort_order_valid" CHECK ("school_classes"."sort_order" BETWEEN 0 AND 1000)
);
--> statement-breakpoint
CREATE TABLE "school_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"academic_year_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "school_sections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "school_sections_tenant_id_class_year_key" UNIQUE("tenant_id","id","class_id","academic_year_id"),
	CONSTRAINT "school_sections_name_valid" CHECK (btrim("school_sections"."name") <> '' AND char_length("school_sections"."name") <= 50)
);
--> statement-breakpoint
CREATE TABLE "subjects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subjects_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "subjects_name_valid" CHECK (btrim("subjects"."name") <> '' AND char_length("subjects"."name") <= 50),
	CONSTRAINT "subjects_sort_order_valid" CHECK ("subjects"."sort_order" BETWEEN 0 AND 1000)
);
--> statement-breakpoint
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_classes" ADD CONSTRAINT "school_classes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_classes" ADD CONSTRAINT "school_classes_pair_branch_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_sections" ADD CONSTRAINT "school_sections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_sections" ADD CONSTRAINT "school_sections_class_fk" FOREIGN KEY ("tenant_id","class_id","branch_program_id","branch_id") REFERENCES "public"."school_classes"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_sections" ADD CONSTRAINT "school_sections_academic_year_fk" FOREIGN KEY ("tenant_id","academic_year_id") REFERENCES "public"."academic_years"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_pair_branch_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "academic_years_tenant_name_lower_key" ON "academic_years" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "school_classes_pair_name_lower_key" ON "school_classes" USING btree ("tenant_id","branch_program_id",lower("name"));--> statement-breakpoint
CREATE INDEX "school_classes_tenant_branch_idx" ON "school_classes" USING btree ("tenant_id","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "school_sections_unique_name_lower_key" ON "school_sections" USING btree ("tenant_id","branch_program_id","academic_year_id","class_id",lower("name"));--> statement-breakpoint
CREATE INDEX "school_sections_tenant_year_idx" ON "school_sections" USING btree ("tenant_id","academic_year_id");--> statement-breakpoint
CREATE INDEX "school_sections_tenant_class_idx" ON "school_sections" USING btree ("tenant_id","class_id");--> statement-breakpoint
CREATE INDEX "school_sections_tenant_branch_idx" ON "school_sections" USING btree ("tenant_id","branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "subjects_pair_name_lower_key" ON "subjects" USING btree ("tenant_id","branch_program_id",lower("name"));--> statement-breakpoint
CREATE INDEX "subjects_tenant_branch_idx" ON "subjects" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
CREATE TRIGGER "academic_years_set_updated_at"
BEFORE UPDATE ON "academic_years"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "school_classes_set_updated_at"
BEFORE UPDATE ON "school_classes"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "school_sections_set_updated_at"
BEFORE UPDATE ON "school_sections"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "subjects_set_updated_at"
BEFORE UPDATE ON "subjects"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE FUNCTION "school_classes_require_school_program"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "branch_programs" bp
    JOIN "programs" p ON p."tenant_id" = bp."tenant_id" AND p."id" = bp."program_id"
    WHERE bp."tenant_id" = NEW.tenant_id
      AND bp."id" = NEW.branch_program_id
      AND p."academic_model" = 'school'
  ) THEN
    RAISE EXCEPTION 'classes can only be added to a school-style program'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'school_classes_school_program_only';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "school_classes_school_program_only"
BEFORE INSERT ON "school_classes"
FOR EACH ROW EXECUTE FUNCTION "school_classes_require_school_program"();
--> statement-breakpoint
CREATE FUNCTION "academic_years_identity_is_fixed"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'an academic year cannot be moved to another institute'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "academic_years_identity_fixed"
BEFORE UPDATE ON "academic_years"
FOR EACH ROW EXECUTE FUNCTION "academic_years_identity_is_fixed"();
--> statement-breakpoint
CREATE FUNCTION "school_classes_identity_is_fixed"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.branch_program_id IS DISTINCT FROM OLD.branch_program_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
    RAISE EXCEPTION 'a class cannot be moved to another institute, branch or program'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "school_classes_identity_fixed"
BEFORE UPDATE ON "school_classes"
FOR EACH ROW EXECUTE FUNCTION "school_classes_identity_is_fixed"();
--> statement-breakpoint
CREATE FUNCTION "school_sections_identity_is_fixed"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.branch_program_id IS DISTINCT FROM OLD.branch_program_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.class_id IS DISTINCT FROM OLD.class_id
     OR NEW.academic_year_id IS DISTINCT FROM OLD.academic_year_id THEN
    RAISE EXCEPTION 'a section cannot be moved to another class, year, branch or institute; only its name and archived state change'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "school_sections_identity_fixed"
BEFORE UPDATE ON "school_sections"
FOR EACH ROW EXECUTE FUNCTION "school_sections_identity_is_fixed"();
--> statement-breakpoint
CREATE FUNCTION "subjects_identity_is_fixed"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.branch_program_id IS DISTINCT FROM OLD.branch_program_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
    RAISE EXCEPTION 'a subject cannot be moved to another institute, branch or program'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "subjects_identity_fixed"
BEFORE UPDATE ON "subjects"
FOR EACH ROW EXECUTE FUNCTION "subjects_identity_is_fixed"();
--> statement-breakpoint
INSERT INTO "app_meta" ("key", "value") VALUES ('schema.school_academics_version', '1')
ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value";
