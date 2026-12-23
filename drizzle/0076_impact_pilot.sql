CREATE TABLE "impact_evaluation_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"evaluation_id" uuid NOT NULL,
	"old_cohort" jsonb NOT NULL,
	"old_measures" jsonb NOT NULL,
	"reason" text NOT NULL,
	"changed_by_user_id" uuid NOT NULL,
	"changed_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "impact_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"question" text NOT NULL,
	"design" text NOT NULL,
	"cohort" jsonb NOT NULL,
	"measures" jsonb NOT NULL,
	"baseline_from" date NOT NULL,
	"baseline_to" date NOT NULL,
	"follow_up_from" date NOT NULL,
	"follow_up_to" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"started_at" timestamp (3) with time zone,
	"change_reason" text,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "impact_evaluations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "impact_evaluations_values_valid" CHECK ("impact_evaluations"."design" IN ('before_after', 'comparison')
        AND "impact_evaluations"."status" IN ('draft', 'running', 'reported')
        AND btrim("impact_evaluations"."title") <> '' AND char_length("impact_evaluations"."title") <= 120
        AND btrim("impact_evaluations"."question") <> '' AND char_length("impact_evaluations"."question") <= 500
        AND jsonb_typeof("impact_evaluations"."cohort") = 'object'
        AND jsonb_typeof("impact_evaluations"."cohort" -> 'groups') = 'array' AND jsonb_array_length("impact_evaluations"."cohort" -> 'groups') BETWEEN 1 AND 50
        AND jsonb_typeof("impact_evaluations"."cohort" -> 'comparison') = 'array' AND jsonb_array_length("impact_evaluations"."cohort" -> 'comparison') <= 50
        AND (("impact_evaluations"."design" = 'comparison') = (jsonb_array_length("impact_evaluations"."cohort" -> 'comparison') > 0))
        AND jsonb_typeof("impact_evaluations"."measures") = 'array' AND jsonb_array_length("impact_evaluations"."measures") BETWEEN 1 AND 8
        AND "impact_evaluations"."baseline_from" <= "impact_evaluations"."baseline_to"
        AND "impact_evaluations"."follow_up_from" <= "impact_evaluations"."follow_up_to"
        AND ("impact_evaluations"."design" = 'comparison' OR "impact_evaluations"."baseline_to" < "impact_evaluations"."follow_up_from")
        AND ("impact_evaluations"."status" = 'draft') = ("impact_evaluations"."started_at" IS NULL)
        AND ("impact_evaluations"."change_reason" IS NULL OR char_length("impact_evaluations"."change_reason") BETWEEN 1 AND 300))
);
--> statement-breakpoint
CREATE TABLE "impact_feedback_forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"evaluation_id" uuid NOT NULL,
	"audience" text NOT NULL,
	"phase" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"closed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "impact_feedback_forms_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "impact_feedback_forms_key" UNIQUE("tenant_id","evaluation_id","audience","phase"),
	CONSTRAINT "impact_feedback_forms_values_valid" CHECK ("impact_feedback_forms"."audience" IN ('teacher', 'student') AND "impact_feedback_forms"."phase" IN ('baseline', 'follow_up')
        AND "impact_feedback_forms"."status" IN ('open', 'closed') AND ("impact_feedback_forms"."status" = 'closed') = ("impact_feedback_forms"."closed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "impact_feedback_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"form_id" uuid NOT NULL,
	"respondent_key" text NOT NULL,
	"group_key" text NOT NULL,
	"answers" jsonb NOT NULL,
	"comment" text,
	"submitted_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "impact_feedback_responses_respondent_key" UNIQUE("tenant_id","form_id","respondent_key"),
	CONSTRAINT "impact_feedback_responses_values_valid" CHECK ("impact_feedback_responses"."respondent_key" ~ '^[0-9a-f]{64}$'
        AND "impact_feedback_responses"."group_key" ~ '^(section|batch|branch):[0-9a-f-]{36}$'
        AND jsonb_typeof("impact_feedback_responses"."answers") = 'array' AND jsonb_array_length("impact_feedback_responses"."answers") BETWEEN 1 AND 10
        AND ("impact_feedback_responses"."comment" IS NULL OR (btrim("impact_feedback_responses"."comment") <> '' AND char_length("impact_feedback_responses"."comment") <= 300)))
);
--> statement-breakpoint
CREATE TABLE "impact_measurements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"evaluation_id" uuid NOT NULL,
	"measure" text NOT NULL,
	"phase" text NOT NULL,
	"arm" text DEFAULT 'pilot' NOT NULL,
	"value" numeric(12, 2),
	"sample_size" integer,
	"missing_reason" text,
	"source" text NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"recorded_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"superseded_at" timestamp (3) with time zone,
	CONSTRAINT "impact_measurements_values_valid" CHECK ("impact_measurements"."phase" IN ('baseline', 'follow_up') AND "impact_measurements"."arm" IN ('pilot', 'comparison')
        AND "impact_measurements"."measure" IN ('check_understood_share', 'retention_understood_share', 'lesson_records_per_week', 'lesson_record_minutes', 'parent_requests_per_week', 'report_hours_per_week', 'exam_average_percent', 'teacher_concept_confidence')
        AND ("impact_measurements"."value" IS NULL) = ("impact_measurements"."missing_reason" IS NOT NULL)
        AND ("impact_measurements"."missing_reason" IS NULL OR "impact_measurements"."missing_reason" IN ('no_data', 'too_few'))
        AND ("impact_measurements"."sample_size" IS NULL OR "impact_measurements"."sample_size" >= 0)
        AND ("impact_measurements"."source" ~ '^computed:[a-z_]+$' OR ("impact_measurements"."source" LIKE 'entered: %' AND char_length("impact_measurements"."source") BETWEEN 10 AND 300)))
);
--> statement-breakpoint
CREATE TABLE "impact_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"evaluation_id" uuid NOT NULL,
	"numbers" jsonb NOT NULL,
	"improved" text NOT NULL,
	"not_improved" text NOT NULL,
	"uncertain" text NOT NULL,
	"limits" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"finalised_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "impact_reports_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "impact_reports_evaluation_key" UNIQUE("tenant_id","evaluation_id"),
	CONSTRAINT "impact_reports_not_improved_required" CHECK (btrim("impact_reports"."not_improved") <> ''),
	CONSTRAINT "impact_reports_values_valid" CHECK (btrim("impact_reports"."limits") <> ''
        AND char_length("impact_reports"."improved") <= 4000 AND char_length("impact_reports"."not_improved") <= 4000
        AND char_length("impact_reports"."uncertain") <= 4000 AND char_length("impact_reports"."limits") <= 4000
        AND jsonb_typeof("impact_reports"."numbers") = 'object' AND pg_column_size("impact_reports"."numbers") <= 65536
        AND "impact_reports"."status" IN ('draft', 'final') AND ("impact_reports"."status" = 'final') = ("impact_reports"."finalised_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "improvement_plan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"title" text NOT NULL,
	"owner_membership_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"note" text,
	"closed_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "improvement_plan_items_values_valid" CHECK (btrim("improvement_plan_items"."title") <> '' AND char_length("improvement_plan_items"."title") <= 200
        AND "improvement_plan_items"."status" IN ('open', 'done', 'dropped')
        AND ("improvement_plan_items"."status" = 'open') = ("improvement_plan_items"."closed_at" IS NULL)
        AND ("improvement_plan_items"."note" IS NULL OR char_length("improvement_plan_items"."note") <= 500))
);
--> statement-breakpoint
ALTER TABLE "impact_evaluation_changes" ADD CONSTRAINT "impact_evaluation_changes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_evaluation_changes" ADD CONSTRAINT "impact_evaluation_changes_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_evaluation_changes" ADD CONSTRAINT "impact_evaluation_changes_evaluation_fk" FOREIGN KEY ("tenant_id","evaluation_id") REFERENCES "public"."impact_evaluations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_evaluations" ADD CONSTRAINT "impact_evaluations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_evaluations" ADD CONSTRAINT "impact_evaluations_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_evaluations" ADD CONSTRAINT "impact_evaluations_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_feedback_forms" ADD CONSTRAINT "impact_feedback_forms_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_feedback_forms" ADD CONSTRAINT "impact_feedback_forms_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_feedback_forms" ADD CONSTRAINT "impact_feedback_forms_evaluation_fk" FOREIGN KEY ("tenant_id","evaluation_id") REFERENCES "public"."impact_evaluations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_feedback_responses" ADD CONSTRAINT "impact_feedback_responses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_feedback_responses" ADD CONSTRAINT "impact_feedback_responses_form_fk" FOREIGN KEY ("tenant_id","form_id") REFERENCES "public"."impact_feedback_forms"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_measurements" ADD CONSTRAINT "impact_measurements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_measurements" ADD CONSTRAINT "impact_measurements_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_measurements" ADD CONSTRAINT "impact_measurements_evaluation_fk" FOREIGN KEY ("tenant_id","evaluation_id") REFERENCES "public"."impact_evaluations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_reports" ADD CONSTRAINT "impact_reports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_reports" ADD CONSTRAINT "impact_reports_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_reports" ADD CONSTRAINT "impact_reports_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impact_reports" ADD CONSTRAINT "impact_reports_evaluation_fk" FOREIGN KEY ("tenant_id","evaluation_id") REFERENCES "public"."impact_evaluations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "improvement_plan_items" ADD CONSTRAINT "improvement_plan_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "improvement_plan_items" ADD CONSTRAINT "improvement_plan_items_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "improvement_plan_items" ADD CONSTRAINT "improvement_plan_items_report_fk" FOREIGN KEY ("tenant_id","report_id") REFERENCES "public"."impact_reports"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "improvement_plan_items" ADD CONSTRAINT "improvement_plan_items_owner_fk" FOREIGN KEY ("tenant_id","owner_membership_id") REFERENCES "public"."tenant_memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "impact_evaluation_changes_evaluation_idx" ON "impact_evaluation_changes" USING btree ("tenant_id","evaluation_id");--> statement-breakpoint
CREATE INDEX "impact_feedback_responses_form_idx" ON "impact_feedback_responses" USING btree ("tenant_id","form_id");--> statement-breakpoint
CREATE UNIQUE INDEX "impact_measurements_current_key" ON "impact_measurements" USING btree ("tenant_id","evaluation_id","measure","phase","arm") WHERE "impact_measurements"."superseded_at" IS NULL;--> statement-breakpoint
CREATE INDEX "improvement_plan_items_report_idx" ON "improvement_plan_items" USING btree ("tenant_id","report_id");--> statement-breakpoint
CREATE TRIGGER impact_evaluations_set_updated_at BEFORE UPDATE ON impact_evaluations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER impact_feedback_forms_set_updated_at BEFORE UPDATE ON impact_feedback_forms FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER impact_reports_set_updated_at BEFORE UPDATE ON impact_reports FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER improvement_plan_items_set_updated_at BEFORE UPDATE ON improvement_plan_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Phase 65 (ADR-0070). An evaluation is never deleted. Its windows and design are fixed once it has started. After the
-- start, the cohort and measures change only with a reason given in the same update: the old cohort and measures are
-- logged with the reason, and the reason is cleared so the next change needs its own. A reported evaluation is final.
CREATE FUNCTION impact_evaluations_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'evaluations are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_evaluations_kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'an evaluation starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_evaluations_flow';
    END IF;
    NEW.change_reason := NULL;
    RETURN NEW;
  END IF;
  IF OLD.status = 'reported' THEN
    RAISE EXCEPTION 'a reported evaluation does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_evaluations_final';
  END IF;
  IF (NEW.tenant_id, NEW.created_by_user_id, NEW.created_at) IS DISTINCT FROM (OLD.tenant_id, OLD.created_by_user_id, OLD.created_at)
    OR (OLD.status = 'running' AND NEW.status = 'draft')
    OR (OLD.status = 'draft' AND NEW.status = 'reported') THEN
    RAISE EXCEPTION 'that change is not allowed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_evaluations_flow';
  END IF;
  IF OLD.status <> 'draft' THEN
    IF (NEW.design, NEW.baseline_from, NEW.baseline_to, NEW.follow_up_from, NEW.follow_up_to, NEW.started_at)
      IS DISTINCT FROM (OLD.design, OLD.baseline_from, OLD.baseline_to, OLD.follow_up_from, OLD.follow_up_to, OLD.started_at) THEN
      RAISE EXCEPTION 'the design and windows are fixed once the evaluation has started'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_evaluations_frozen';
    END IF;
    IF (NEW.cohort, NEW.measures) IS DISTINCT FROM (OLD.cohort, OLD.measures) THEN
      IF NEW.change_reason IS NULL THEN
        RAISE EXCEPTION 'the cohort and measures change only with a recorded reason after the start'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_evaluations_frozen';
      END IF;
      INSERT INTO impact_evaluation_changes (tenant_id, evaluation_id, old_cohort, old_measures, reason, changed_by_user_id)
      VALUES (OLD.tenant_id, OLD.id, OLD.cohort, OLD.measures, NEW.change_reason, NEW.updated_by_user_id);
    END IF;
  END IF;
  NEW.change_reason := NULL;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER impact_evaluations_guard BEFORE INSERT OR UPDATE OR DELETE ON impact_evaluations FOR EACH ROW EXECUTE FUNCTION impact_evaluations_guard();
--> statement-breakpoint
CREATE FUNCTION impact_append_only_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are kept as they were', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER impact_evaluation_changes_guard BEFORE UPDATE OR DELETE ON impact_evaluation_changes FOR EACH ROW EXECUTE FUNCTION impact_append_only_guard();
--> statement-breakpoint
CREATE TRIGGER impact_feedback_responses_guard BEFORE UPDATE OR DELETE ON impact_feedback_responses FOR EACH ROW EXECUTE FUNCTION impact_append_only_guard();
--> statement-breakpoint
-- A measurement belongs to a started evaluation that is not reported, and to one of its windows' phases; it is never
-- changed except to be superseded once by a newer number, and never deleted.
CREATE FUNCTION impact_measurements_guard() RETURNS trigger AS $$
DECLARE
  st text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'measurements are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_measurements_kept';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.superseded_at IS NOT NULL OR NEW.superseded_at IS NULL
      OR (to_jsonb(NEW) - 'superseded_at') IS DISTINCT FROM (to_jsonb(OLD) - 'superseded_at') THEN
      RAISE EXCEPTION 'a measurement is only ever superseded by a newer one'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_measurements_frozen';
    END IF;
    RETURN NEW;
  END IF;
  SELECT e.status INTO st FROM impact_evaluations e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.evaluation_id;
  IF st IS DISTINCT FROM 'running' THEN
    RAISE EXCEPTION 'numbers are recorded only while the evaluation is running'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_measurements_flow';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER impact_measurements_guard BEFORE INSERT OR UPDATE OR DELETE ON impact_measurements FOR EACH ROW EXECUTE FUNCTION impact_measurements_guard();
--> statement-breakpoint
-- Answers go only to an open form; forms are never deleted and a closed one stays closed.
CREATE FUNCTION impact_feedback_forms_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'forms are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_feedback_forms_kept';
  END IF;
  IF OLD.status = 'closed'
    OR (to_jsonb(NEW) - 'status' - 'closed_at' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'closed_at' - 'updated_at') THEN
    RAISE EXCEPTION 'a form only closes, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_feedback_forms_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER impact_feedback_forms_guard BEFORE UPDATE OR DELETE ON impact_feedback_forms FOR EACH ROW EXECUTE FUNCTION impact_feedback_forms_guard();
--> statement-breakpoint
CREATE FUNCTION impact_feedback_responses_insert_guard() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM impact_feedback_forms f WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.form_id AND f.status = 'open') THEN
    RAISE EXCEPTION 'the form is closed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_feedback_responses_open';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER impact_feedback_responses_insert_guard BEFORE INSERT ON impact_feedback_responses FOR EACH ROW EXECUTE FUNCTION impact_feedback_responses_insert_guard();
--> statement-breakpoint
-- A report is kept; a final one never changes; its numbers are the copy taken when it was made.
CREATE FUNCTION impact_reports_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'reports are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_reports_kept';
  END IF;
  IF OLD.status = 'final' THEN
    RAISE EXCEPTION 'a final report does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_reports_final';
  END IF;
  IF (NEW.tenant_id, NEW.evaluation_id, NEW.numbers, NEW.created_by_user_id, NEW.created_at)
    IS DISTINCT FROM (OLD.tenant_id, OLD.evaluation_id, OLD.numbers, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'the numbers of a report are fixed when it is made'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'impact_reports_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER impact_reports_guard BEFORE UPDATE OR DELETE ON impact_reports FOR EACH ROW EXECUTE FUNCTION impact_reports_guard();
--> statement-breakpoint
CREATE FUNCTION improvement_plan_items_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'plan items are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'improvement_plan_items_kept';
  END IF;
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'a closed plan item does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'improvement_plan_items_final';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER improvement_plan_items_guard BEFORE UPDATE OR DELETE ON improvement_plan_items FOR EACH ROW EXECUTE FUNCTION improvement_plan_items_guard();
