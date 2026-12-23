CREATE TABLE "support_path_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"path_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"activity_id" uuid NOT NULL,
	"guidance" text DEFAULT '' NOT NULL,
	"guidance_from_ai" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_path_steps_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "support_path_steps_position_key" UNIQUE("tenant_id","path_id","position"),
	CONSTRAINT "support_path_steps_values_valid" CHECK ("support_path_steps"."kind" IN ('check_prerequisite', 'concrete_example', 'worked_example', 'similar_less_support', 'unfamiliar_application')
        AND "support_path_steps"."position" BETWEEN 1 AND 10
        AND char_length("support_path_steps"."guidance") <= 400)
);
--> statement-breakpoint
CREATE TABLE "support_paths" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp (3) with time zone,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_paths_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "support_paths_status_valid" CHECK ("support_paths"."status" IN ('draft', 'reviewed', 'archived')
        AND ("support_paths"."status" = 'draft') = ("support_paths"."reviewed_at" IS NULL)
        AND ("support_paths"."reviewed_at" IS NULL) = ("support_paths"."reviewed_by_user_id" IS NULL)
        AND ("support_paths"."status" = 'archived') = ("support_paths"."archived_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "support_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"path_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"evidence_ids" jsonb NOT NULL,
	"reasoning" text NOT NULL,
	"alternatives" jsonb DEFAULT '["language", "wording", "access", "task_design"]'::jsonb NOT NULL,
	"other_reason" text,
	"status" text DEFAULT 'proposed' NOT NULL,
	"final_step_id" uuid,
	"teacher_note" text,
	"decided_by_user_id" uuid,
	"decided_at" timestamp (3) with time zone,
	"outcome" text,
	"outcome_checked_at" timestamp (3) with time zone,
	"proposal_key" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_suggestions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "support_suggestions_proposal_key" UNIQUE("tenant_id","proposal_key"),
	CONSTRAINT "support_suggestions_values_valid" CHECK ("support_suggestions"."direction" IN ('support', 'challenge')
        AND "support_suggestions"."status" IN ('proposed', 'accepted', 'edited', 'rejected')
        AND ("support_suggestions"."other_reason" IS NULL OR "support_suggestions"."other_reason" IN ('language', 'wording', 'access', 'task_design'))
        AND ("support_suggestions"."outcome" IS NULL OR "support_suggestions"."outcome" IN ('improved', 'not_yet'))
        AND jsonb_typeof("support_suggestions"."evidence_ids") = 'array' AND jsonb_array_length("support_suggestions"."evidence_ids") BETWEEN 1 AND 20
        AND btrim("support_suggestions"."reasoning") <> '' AND char_length("support_suggestions"."reasoning") <= 600
        AND ("support_suggestions"."teacher_note" IS NULL OR char_length("support_suggestions"."teacher_note") <= 300)
        AND ("support_suggestions"."status" = 'proposed') = ("support_suggestions"."decided_at" IS NULL)
        AND ("support_suggestions"."decided_at" IS NULL) = ("support_suggestions"."decided_by_user_id" IS NULL)
        AND ("support_suggestions"."status" = 'edited') = ("support_suggestions"."final_step_id" IS NOT NULL)
        AND ("support_suggestions"."outcome" IS NULL OR "support_suggestions"."status" IN ('accepted', 'edited'))
        AND ("support_suggestions"."outcome" IS NULL) = ("support_suggestions"."outcome_checked_at" IS NULL)
        AND char_length("support_suggestions"."proposal_key") BETWEEN 1 AND 250)
);
--> statement-breakpoint
ALTER TABLE "education_ai_usage" DROP CONSTRAINT "education_ai_usage_purpose_valid";--> statement-breakpoint
ALTER TABLE "support_path_steps" ADD CONSTRAINT "support_path_steps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_path_steps" ADD CONSTRAINT "support_path_steps_path_fk" FOREIGN KEY ("tenant_id","path_id") REFERENCES "public"."support_paths"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_path_steps" ADD CONSTRAINT "support_path_steps_activity_fk" FOREIGN KEY ("tenant_id","activity_id") REFERENCES "public"."learning_activities"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_paths" ADD CONSTRAINT "support_paths_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_paths" ADD CONSTRAINT "support_paths_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_paths" ADD CONSTRAINT "support_paths_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_paths" ADD CONSTRAINT "support_paths_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_suggestions" ADD CONSTRAINT "support_suggestions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_suggestions" ADD CONSTRAINT "support_suggestions_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_suggestions" ADD CONSTRAINT "support_suggestions_path_fk" FOREIGN KEY ("tenant_id","path_id") REFERENCES "public"."support_paths"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_suggestions" ADD CONSTRAINT "support_suggestions_step_fk" FOREIGN KEY ("tenant_id","step_id") REFERENCES "public"."support_path_steps"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_suggestions" ADD CONSTRAINT "support_suggestions_final_step_fk" FOREIGN KEY ("tenant_id","final_step_id") REFERENCES "public"."support_path_steps"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_suggestions" ADD CONSTRAINT "support_suggestions_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_suggestions" ADD CONSTRAINT "support_suggestions_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_suggestions" ADD CONSTRAINT "support_suggestions_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "support_paths_live_key" ON "support_paths" USING btree ("tenant_id","concept_id") WHERE "support_paths"."status" <> 'archived';--> statement-breakpoint
CREATE INDEX "support_suggestions_enrollment_idx" ON "support_suggestions" USING btree ("tenant_id","enrollment_id","concept_id");--> statement-breakpoint
ALTER TABLE "education_ai_usage" ADD CONSTRAINT "education_ai_usage_purpose_valid" CHECK ("education_ai_usage"."purpose" IN ('structure_note', 'suggest_objectives', 'draft_activity', 'suggest_rating', 'support_guidance'));--> statement-breakpoint
-- Phase 71 (ADR-0076): hand-written rules below.
CREATE TRIGGER support_paths_set_updated_at BEFORE UPDATE ON support_paths FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A path keeps its concept; it moves draft -> reviewed -> archived, never back. Nothing is deleted.
CREATE FUNCTION support_paths_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'support paths are archived, not deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_paths_kept';
  END IF;
  IF (NEW.tenant_id, NEW.concept_id, NEW.created_by_user_id) IS DISTINCT FROM (OLD.tenant_id, OLD.concept_id, OLD.created_by_user_id)
    OR (OLD.status = 'reviewed' AND NEW.status = 'draft') OR (OLD.status = 'archived' AND NEW.status <> 'archived') THEN
    RAISE EXCEPTION 'a path keeps its concept and only moves forward'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_paths_forward_only';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER support_paths_guard BEFORE UPDATE OR DELETE ON support_paths FOR EACH ROW EXECUTE FUNCTION support_paths_guard();
--> statement-breakpoint
-- Steps change only while their path is a draft; each points at an approved or published activity of the path's
-- concept or of one of its reviewed prerequisites.
CREATE FUNCTION support_path_steps_guard() RETURNS trigger AS $$
DECLARE
  path_status text;
  path_concept uuid;
  row_tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  row_path uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.path_id ELSE NEW.path_id END;
BEGIN
  SELECT p.status, p.concept_id INTO path_status, path_concept FROM support_paths p
  WHERE p.tenant_id = row_tenant AND p.id = row_path;
  IF path_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'a reviewed path is not changed; start a new one'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_path_steps_draft_only';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.path_id, NEW.tenant_id) IS DISTINCT FROM (OLD.path_id, OLD.tenant_id) THEN
    RAISE EXCEPTION 'a step stays in its path'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_path_steps_draft_only';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM learning_activities a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.activity_id
      AND a.status IN ('teacher_approved', 'published')
      AND (a.concept_id = path_concept OR EXISTS (SELECT 1 FROM concept_prerequisites c WHERE c.tenant_id = NEW.tenant_id
        AND c.concept_id = path_concept AND c.prerequisite_concept_id = a.concept_id AND c.status = 'reviewed'))) THEN
    RAISE EXCEPTION 'a step points at an approved activity of the concept or one of its prerequisites'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_path_steps_activity_valid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER support_path_steps_guard BEFORE INSERT OR UPDATE OR DELETE ON support_path_steps FOR EACH ROW EXECUTE FUNCTION support_path_steps_guard();
--> statement-breakpoint
-- A suggestion is about one student's evidence on the path's concept, from a reviewed path; a decision is final and
-- an outcome is recorded once. Nothing is deleted.
CREATE FUNCTION support_suggestions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'suggestions are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_suggestions_kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' OR NEW.outcome IS NOT NULL THEN
      RAISE EXCEPTION 'a suggestion starts as proposed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'support_suggestions_start';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM support_paths p JOIN support_path_steps s ON s.tenant_id = p.tenant_id AND s.path_id = p.id
      WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.path_id AND p.status = 'reviewed' AND p.concept_id = NEW.concept_id
        AND s.id = NEW.step_id) THEN
      RAISE EXCEPTION 'suggestions come from a step of a reviewed path for the concept'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'support_suggestions_reviewed_path';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM student_enrollments e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.enrollment_id
      AND e.student_id = NEW.student_id) THEN
      RAISE EXCEPTION 'the enrollment belongs to another student'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'support_suggestions_student_mismatch';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(NEW.evidence_ids) x WHERE NOT EXISTS (
      SELECT 1 FROM assessment_evidence a WHERE a.tenant_id = NEW.tenant_id AND a.id::text = x
        AND a.enrollment_id = NEW.enrollment_id AND a.concept_id = NEW.concept_id)) THEN
      RAISE EXCEPTION 'the evidence is this student''s, on this concept'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'support_suggestions_own_evidence';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.path_id, NEW.step_id, NEW.concept_id, NEW.student_id, NEW.enrollment_id, NEW.direction,
      NEW.evidence_ids, NEW.reasoning, NEW.alternatives, NEW.proposal_key, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.path_id, OLD.step_id, OLD.concept_id, OLD.student_id, OLD.enrollment_id,
      OLD.direction, OLD.evidence_ids, OLD.reasoning, OLD.alternatives, OLD.proposal_key, OLD.created_at)
    OR (OLD.status <> 'proposed' AND (NEW.status, NEW.final_step_id, NEW.teacher_note, NEW.other_reason, NEW.decided_at)
      IS DISTINCT FROM (OLD.status, OLD.final_step_id, OLD.teacher_note, OLD.other_reason, OLD.decided_at))
    OR (OLD.outcome IS NOT NULL AND (NEW.outcome, NEW.outcome_checked_at) IS DISTINCT FROM (OLD.outcome, OLD.outcome_checked_at)) THEN
    RAISE EXCEPTION 'a suggestion never changes; a decision and an outcome are recorded once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_suggestions_frozen';
  END IF;
  IF NEW.final_step_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM support_path_steps s
    WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.final_step_id AND s.path_id = NEW.path_id) THEN
    RAISE EXCEPTION 'the chosen step belongs to the same path'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_suggestions_final_step_path';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER support_suggestions_guard BEFORE INSERT OR UPDATE OR DELETE ON support_suggestions FOR EACH ROW EXECUTE FUNCTION support_suggestions_guard();
