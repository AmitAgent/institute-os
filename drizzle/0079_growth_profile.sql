CREATE TABLE "growth_dimensions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"rubric_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"meaning" text NOT NULL,
	"evidence_hint" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "growth_dimensions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "growth_dimensions_key" UNIQUE("tenant_id","rubric_id","key"),
	CONSTRAINT "growth_dimensions_key_valid" CHECK ("growth_dimensions"."key" IN ('understanding', 'application', 'reasoning', 'expression', 'curiosity', 'persistence', 'collaboration', 'growth_over_time')),
	CONSTRAINT "growth_dimensions_text_valid" CHECK (btrim("growth_dimensions"."name") <> '' AND char_length("growth_dimensions"."name") <= 60
        AND btrim("growth_dimensions"."meaning") <> '' AND char_length("growth_dimensions"."meaning") <= 400
        AND btrim("growth_dimensions"."evidence_hint") <> '' AND char_length("growth_dimensions"."evidence_hint") <= 300)
);
--> statement-breakpoint
CREATE TABLE "growth_rubrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"stage" text NOT NULL,
	"applies_to" text NOT NULL,
	"levels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "growth_rubrics_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "growth_rubrics_key" UNIQUE("tenant_id","key"),
	CONSTRAINT "growth_rubrics_stage_valid" CHECK ("growth_rubrics"."stage" IN ('early_years', 'primary', 'middle', 'secondary')),
	CONSTRAINT "growth_rubrics_key_valid" CHECK ("growth_rubrics"."key" ~ '^[a-z][a-z0-9_]{1,39}$'),
	CONSTRAINT "growth_rubrics_text_valid" CHECK (btrim("growth_rubrics"."name") <> '' AND char_length("growth_rubrics"."name") <= 80 AND char_length("growth_rubrics"."applies_to") <= 120),
	CONSTRAINT "growth_rubrics_levels_shape" CHECK (jsonb_typeof("growth_rubrics"."levels") = 'array' AND jsonb_array_length("growth_rubrics"."levels") <= 5),
	CONSTRAINT "growth_rubrics_early_years_no_levels" CHECK ("growth_rubrics"."stage" <> 'early_years' OR jsonb_array_length("growth_rubrics"."levels") = 0)
);
--> statement-breakpoint
CREATE TABLE "growth_snapshot_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"dimension_id" uuid NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"level" text,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "growth_snapshot_entries_key" UNIQUE("tenant_id","snapshot_id","version","dimension_id"),
	CONSTRAINT "growth_snapshot_entries_evidence_shape" CHECK (jsonb_typeof("growth_snapshot_entries"."evidence") = 'array' AND jsonb_array_length("growth_snapshot_entries"."evidence") <= 20),
	CONSTRAINT "growth_snapshot_entries_needs_evidence" CHECK (jsonb_array_length("growth_snapshot_entries"."evidence") > 0 OR ("growth_snapshot_entries"."note" = '' AND "growth_snapshot_entries"."level" IS NULL)),
	CONSTRAINT "growth_snapshot_entries_note_valid" CHECK (char_length("growth_snapshot_entries"."note") <= 400)
);
--> statement-breakpoint
CREATE TABLE "growth_snapshot_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"summary" text NOT NULL,
	"change_reason" text,
	"saved_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "growth_snapshot_versions_key" UNIQUE("tenant_id","snapshot_id","version"),
	CONSTRAINT "growth_snapshot_versions_text_valid" CHECK (char_length("growth_snapshot_versions"."summary") <= 1200 AND ("growth_snapshot_versions"."change_reason" IS NULL OR char_length("growth_snapshot_versions"."change_reason") <= 300))
);
--> statement-breakpoint
CREATE TABLE "growth_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"rubric_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"confirmed_by_user_id" uuid,
	"confirmed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "growth_snapshots_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "growth_snapshots_period_key" UNIQUE("tenant_id","enrollment_id","period_start","period_end"),
	CONSTRAINT "growth_snapshots_status_valid" CHECK ("growth_snapshots"."status" IN ('draft', 'teacher_confirmed')),
	CONSTRAINT "growth_snapshots_period_valid" CHECK ("growth_snapshots"."period_end" >= "growth_snapshots"."period_start" AND "growth_snapshots"."period_end" - "growth_snapshots"."period_start" <= 400),
	CONSTRAINT "growth_snapshots_confirmed_consistent" CHECK (("growth_snapshots"."status" = 'teacher_confirmed') = ("growth_snapshots"."confirmed_at" IS NOT NULL)
        AND ("growth_snapshots"."confirmed_at" IS NULL) = ("growth_snapshots"."confirmed_by_user_id" IS NULL)
        AND ("growth_snapshots"."status" = 'draft' OR "growth_snapshots"."version" > 0))
);
--> statement-breakpoint
ALTER TABLE "growth_dimensions" ADD CONSTRAINT "growth_dimensions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_dimensions" ADD CONSTRAINT "growth_dimensions_rubric_fk" FOREIGN KEY ("tenant_id","rubric_id") REFERENCES "public"."growth_rubrics"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_rubrics" ADD CONSTRAINT "growth_rubrics_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshot_entries" ADD CONSTRAINT "growth_snapshot_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshot_entries" ADD CONSTRAINT "growth_snapshot_entries_version_fk" FOREIGN KEY ("tenant_id","snapshot_id","version") REFERENCES "public"."growth_snapshot_versions"("tenant_id","snapshot_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshot_entries" ADD CONSTRAINT "growth_snapshot_entries_dimension_fk" FOREIGN KEY ("tenant_id","dimension_id") REFERENCES "public"."growth_dimensions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshot_versions" ADD CONSTRAINT "growth_snapshot_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshot_versions" ADD CONSTRAINT "growth_snapshot_versions_saved_by_user_id_users_id_fk" FOREIGN KEY ("saved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshot_versions" ADD CONSTRAINT "growth_snapshot_versions_snapshot_fk" FOREIGN KEY ("tenant_id","snapshot_id") REFERENCES "public"."growth_snapshots"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshots" ADD CONSTRAINT "growth_snapshots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshots" ADD CONSTRAINT "growth_snapshots_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshots" ADD CONSTRAINT "growth_snapshots_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshots" ADD CONSTRAINT "growth_snapshots_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshots" ADD CONSTRAINT "growth_snapshots_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_snapshots" ADD CONSTRAINT "growth_snapshots_rubric_fk" FOREIGN KEY ("tenant_id","rubric_id") REFERENCES "public"."growth_rubrics"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "growth_snapshots_student_idx" ON "growth_snapshots" USING btree ("tenant_id","student_id");--> statement-breakpoint
-- Phase 70 (ADR-0075): hand-written rules below.
CREATE TRIGGER growth_rubrics_set_updated_at BEFORE UPDATE ON growth_rubrics FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER growth_dimensions_set_updated_at BEFORE UPDATE ON growth_dimensions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER growth_snapshots_set_updated_at BEFORE UPDATE ON growth_snapshots FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A rubric keeps its stage, and a dimension its rubric and key; levels are words, never numbers. Nothing is deleted.
CREATE FUNCTION growth_rubrics_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'rubrics are archived, not deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_rubrics_kept';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.key, NEW.stage) IS DISTINCT FROM (OLD.tenant_id, OLD.key, OLD.stage) THEN
    RAISE EXCEPTION 'a rubric keeps its key and stage'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_rubrics_identity_frozen';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.levels) l
    WHERE jsonb_typeof(l) <> 'string' OR btrim(l #>> '{}') = '' OR (l #>> '{}') ~ '[0-9]' OR char_length(l #>> '{}') > 40) THEN
    RAISE EXCEPTION 'levels are short words, never numbers'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_rubrics_levels_words';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER growth_rubrics_guard BEFORE INSERT OR UPDATE OR DELETE ON growth_rubrics FOR EACH ROW EXECUTE FUNCTION growth_rubrics_guard();
--> statement-breakpoint
CREATE FUNCTION growth_dimensions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'dimensions are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_dimensions_kept';
  END IF;
  IF (NEW.tenant_id, NEW.rubric_id, NEW.key) IS DISTINCT FROM (OLD.tenant_id, OLD.rubric_id, OLD.key) THEN
    RAISE EXCEPTION 'a dimension keeps its rubric and key'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_dimensions_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER growth_dimensions_guard BEFORE UPDATE OR DELETE ON growth_dimensions FOR EACH ROW EXECUTE FUNCTION growth_dimensions_guard();
--> statement-breakpoint
-- A snapshot is about one student's one enrollment, one rubric and one period; it moves forward one version at a
-- time (only to a version that exists); once confirmed it stays confirmed. Nothing is deleted.
CREATE FUNCTION growth_snapshots_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'snapshots are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshots_kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM student_enrollments e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.enrollment_id
      AND e.student_id = NEW.student_id) THEN
      RAISE EXCEPTION 'the enrollment belongs to another student'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshots_student_mismatch';
    END IF;
    IF NEW.version <> 0 OR NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'a snapshot starts as an empty draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshots_start';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.student_id, NEW.enrollment_id, NEW.rubric_id, NEW.period_start, NEW.period_end,
      NEW.created_by_user_id, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.student_id, OLD.enrollment_id, OLD.rubric_id, OLD.period_start,
      OLD.period_end, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a snapshot stays about the same student, rubric and period'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshots_identity_frozen';
  END IF;
  IF NEW.version NOT IN (OLD.version, OLD.version + 1) THEN
    RAISE EXCEPTION 'a snapshot moves forward one version at a time'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshots_version_step';
  END IF;
  IF NEW.version <> OLD.version AND NOT EXISTS (SELECT 1 FROM growth_snapshot_versions v
    WHERE v.tenant_id = NEW.tenant_id AND v.snapshot_id = NEW.id AND v.version = NEW.version) THEN
    RAISE EXCEPTION 'save the version first'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshots_version_exists';
  END IF;
  IF OLD.status = 'teacher_confirmed' AND NEW.status <> 'teacher_confirmed' THEN
    RAISE EXCEPTION 'a confirmed snapshot stays confirmed; correct it with a new version'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshots_confirmed_stays';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER growth_snapshots_guard BEFORE INSERT OR UPDATE OR DELETE ON growth_snapshots FOR EACH ROW EXECUTE FUNCTION growth_snapshots_guard();
--> statement-breakpoint
-- Versions and entries are written once: a new version for every change.
CREATE FUNCTION growth_content_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'saved content never changes; save a new version'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_content_append_only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER growth_snapshot_versions_append_only BEFORE UPDATE OR DELETE ON growth_snapshot_versions FOR EACH ROW EXECUTE FUNCTION growth_content_append_only();
--> statement-breakpoint
CREATE TRIGGER growth_snapshot_entries_append_only BEFORE UPDATE OR DELETE ON growth_snapshot_entries FOR EACH ROW EXECUTE FUNCTION growth_content_append_only();
--> statement-breakpoint
CREATE FUNCTION growth_snapshot_versions_guard() RETURNS trigger AS $$
DECLARE
  current integer;
BEGIN
  SELECT s.version INTO current FROM growth_snapshots s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.snapshot_id;
  IF NEW.version <> current + 1 THEN
    RAISE EXCEPTION 'a new version follows the one shown'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshot_versions_next';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER growth_snapshot_versions_guard BEFORE INSERT ON growth_snapshot_versions FOR EACH ROW EXECUTE FUNCTION growth_snapshot_versions_guard();
--> statement-breakpoint
-- An entry: a dimension of the snapshot's own rubric; a level only from that rubric's words (so never in early years);
-- evidence only of the same student.
CREATE FUNCTION growth_snapshot_entries_guard() RETURNS trigger AS $$
DECLARE
  snap record;
  ref jsonb;
  ok boolean;
BEGIN
  SELECT s.student_id, s.rubric_id, s.version, r.levels INTO snap
  FROM growth_snapshots s JOIN growth_rubrics r ON r.tenant_id = s.tenant_id AND r.id = s.rubric_id
  WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.snapshot_id;
  IF NEW.version <> snap.version + 1 THEN
    RAISE EXCEPTION 'entries belong to the version being saved'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshot_entries_version';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM growth_dimensions d WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.dimension_id
    AND d.rubric_id = snap.rubric_id) THEN
    RAISE EXCEPTION 'the dimension belongs to another rubric'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshot_entries_dimension_rubric';
  END IF;
  IF NEW.level IS NOT NULL AND NOT (snap.levels ? NEW.level) THEN
    RAISE EXCEPTION 'this rubric has no such level'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshot_entries_level_valid';
  END IF;
  FOR ref IN SELECT * FROM jsonb_array_elements(NEW.evidence) LOOP
    IF jsonb_typeof(ref) <> 'object' OR NOT (ref ? 'kind' AND ref ? 'id')
      OR (ref ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'evidence is {kind, id}'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshot_entries_evidence_shape_item';
    END IF;
    ok := CASE ref ->> 'kind'
      WHEN 'observation' THEN EXISTS (SELECT 1 FROM teacher_observations o WHERE o.tenant_id = NEW.tenant_id
        AND o.id = (ref ->> 'id')::uuid AND o.student_id = snap.student_id AND o.withdrawn_at IS NULL)
      WHEN 'assessment' THEN EXISTS (SELECT 1 FROM assessment_evidence a WHERE a.tenant_id = NEW.tenant_id
        AND a.id = (ref ->> 'id')::uuid AND a.student_id = snap.student_id AND a.withdrawn_at IS NULL)
      WHEN 'activity' THEN EXISTS (SELECT 1 FROM student_activity_records r WHERE r.tenant_id = NEW.tenant_id
        AND r.id = (ref ->> 'id')::uuid AND r.student_id = snap.student_id)
      WHEN 'attempt' THEN EXISTS (SELECT 1 FROM student_attempts t WHERE t.tenant_id = NEW.tenant_id
        AND t.id = (ref ->> 'id')::uuid AND t.student_id = snap.student_id)
      ELSE false
    END;
    IF NOT ok THEN
      RAISE EXCEPTION 'evidence must be this student''s own, and not withdrawn'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'growth_snapshot_entries_own_evidence';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER growth_snapshot_entries_guard BEFORE INSERT ON growth_snapshot_entries FOR EACH ROW EXECUTE FUNCTION growth_snapshot_entries_guard();
