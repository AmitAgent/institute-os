CREATE TABLE "assessment_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"evidence_type" text NOT NULL,
	"result" text NOT NULL,
	"attempt_id" uuid,
	"question_index" integer,
	"observation_id" uuid,
	"retention_check_id" uuid,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"recorded_by_user_id" uuid,
	"recorded_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"withdrawn_by_user_id" uuid,
	"withdrawn_at" timestamp (3) with time zone,
	"withdraw_reason" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessment_evidence_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "assessment_evidence_type_valid" CHECK ("assessment_evidence"."evidence_type" IN ('practice', 'explanation_check', 'application_check', 'delayed_retention', 'teacher_observation')),
	CONSTRAINT "assessment_evidence_result_valid" CHECK ("assessment_evidence"."result" IN ('understood', 'partly', 'not_yet')),
	CONSTRAINT "assessment_evidence_source_consistent" CHECK (CASE "assessment_evidence"."evidence_type"
        WHEN 'practice' THEN "assessment_evidence"."attempt_id" IS NOT NULL AND "assessment_evidence"."question_index" IS NULL AND "assessment_evidence"."recorded_by_user_id" IS NULL
          AND "assessment_evidence"."observation_id" IS NULL AND "assessment_evidence"."retention_check_id" IS NULL
        WHEN 'delayed_retention' THEN "assessment_evidence"."retention_check_id" IS NOT NULL AND "assessment_evidence"."recorded_by_user_id" IS NOT NULL
          AND "assessment_evidence"."attempt_id" IS NULL AND "assessment_evidence"."observation_id" IS NULL
        WHEN 'teacher_observation' THEN "assessment_evidence"."observation_id" IS NOT NULL AND "assessment_evidence"."recorded_by_user_id" IS NOT NULL
          AND "assessment_evidence"."attempt_id" IS NULL AND "assessment_evidence"."retention_check_id" IS NULL
        ELSE "assessment_evidence"."recorded_by_user_id" IS NOT NULL AND ("assessment_evidence"."attempt_id" IS NULL) = ("assessment_evidence"."question_index" IS NULL)
          AND "assessment_evidence"."observation_id" IS NULL AND "assessment_evidence"."retention_check_id" IS NULL
      END),
	CONSTRAINT "assessment_evidence_text_valid" CHECK (char_length("assessment_evidence"."note") <= 300 AND ("assessment_evidence"."question_index" IS NULL OR "assessment_evidence"."question_index" BETWEEN 0 AND 19)
        AND jsonb_typeof("assessment_evidence"."detail") = 'object' AND pg_column_size("assessment_evidence"."detail") <= 1024),
	CONSTRAINT "assessment_evidence_withdrawn_consistent" CHECK (("assessment_evidence"."withdrawn_at" IS NULL) = ("assessment_evidence"."withdrawn_by_user_id" IS NULL) AND ("assessment_evidence"."withdrawn_at" IS NULL) = ("assessment_evidence"."withdraw_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "insight_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"min_evidence" integer DEFAULT 3 NOT NULL,
	"retention_check_days" integer DEFAULT 14 NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insight_settings_values_valid" CHECK ("insight_settings"."min_evidence" BETWEEN 2 AND 10 AND "insight_settings"."retention_check_days" BETWEEN 3 AND 90)
);
--> statement-breakpoint
CREATE TABLE "learning_recommendations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"enrollment_id" uuid,
	"action" text NOT NULL,
	"suggested_text" text NOT NULL,
	"final_text" text,
	"evidence_ids" jsonb NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"proposal_key" text NOT NULL,
	"created_by_user_id" uuid,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_recommendations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "learning_recommendations_proposal_key" UNIQUE("tenant_id","proposal_key"),
	CONSTRAINT "learning_recommendations_one_group" CHECK (("learning_recommendations"."section_id" IS NULL) <> ("learning_recommendations"."batch_id" IS NULL)),
	CONSTRAINT "learning_recommendations_values_valid" CHECK ("learning_recommendations"."action" IN ('reteach', 'small_group', 'extra_practice', 'check_again')
        AND "learning_recommendations"."source" IN ('system', 'teacher')
        AND "learning_recommendations"."status" IN ('proposed', 'accepted', 'edited', 'dismissed')
        AND btrim("learning_recommendations"."suggested_text") <> '' AND char_length("learning_recommendations"."suggested_text") <= 400
        AND ("learning_recommendations"."final_text" IS NULL OR (btrim("learning_recommendations"."final_text") <> '' AND char_length("learning_recommendations"."final_text") <= 400))
        AND ("learning_recommendations"."status" = 'edited') = ("learning_recommendations"."final_text" IS NOT NULL)
        AND ("learning_recommendations"."status" = 'proposed') = ("learning_recommendations"."reviewed_at" IS NULL)
        AND ("learning_recommendations"."reviewed_at" IS NULL) = ("learning_recommendations"."reviewed_by_user_id" IS NULL)
        AND ("learning_recommendations"."source" = 'teacher') = ("learning_recommendations"."created_by_user_id" IS NOT NULL)
        AND jsonb_typeof("learning_recommendations"."evidence_ids") = 'array' AND jsonb_array_length("learning_recommendations"."evidence_ids") <= 50
        AND ("learning_recommendations"."source" = 'teacher' OR jsonb_array_length("learning_recommendations"."evidence_ids") >= 1)
        AND char_length("learning_recommendations"."proposal_key") BETWEEN 1 AND 250)
);
--> statement-breakpoint
CREATE TABLE "misconception_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"activity_id" uuid,
	"question_index" integer,
	"pattern_key" text NOT NULL,
	"pattern" text NOT NULL,
	"supporting_count" integer NOT NULL,
	"source" text NOT NULL,
	"review_status" text NOT NULL,
	"created_by_user_id" uuid,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "misconception_summaries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "misconception_summaries_pattern_key" UNIQUE NULLS NOT DISTINCT("tenant_id","concept_id","section_id","batch_id","activity_id","question_index","pattern_key"),
	CONSTRAINT "misconception_summaries_one_group" CHECK (("misconception_summaries"."section_id" IS NULL) <> ("misconception_summaries"."batch_id" IS NULL)),
	CONSTRAINT "misconception_summaries_values_valid" CHECK ("misconception_summaries"."source" IN ('system', 'teacher') AND "misconception_summaries"."review_status" IN ('proposed', 'confirmed', 'dismissed')
        AND btrim("misconception_summaries"."pattern") <> '' AND char_length("misconception_summaries"."pattern") <= 300 AND char_length("misconception_summaries"."pattern_key") BETWEEN 1 AND 250
        AND "misconception_summaries"."supporting_count" >= 0 AND ("misconception_summaries"."review_status" = 'proposed') = ("misconception_summaries"."reviewed_at" IS NULL)
        AND ("misconception_summaries"."reviewed_at" IS NULL) = ("misconception_summaries"."reviewed_by_user_id" IS NULL)
        AND ("misconception_summaries"."source" = 'teacher') = ("misconception_summaries"."created_by_user_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "rating_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"question_index" integer NOT NULL,
	"suggested_result" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"asked_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rating_suggestions_answer_key" UNIQUE("tenant_id","attempt_id","question_index"),
	CONSTRAINT "rating_suggestions_values_valid" CHECK ("rating_suggestions"."suggested_result" IN ('understood', 'partly', 'not_yet') AND char_length("rating_suggestions"."reason") <= 300
        AND "rating_suggestions"."question_index" BETWEEN 0 AND 19)
);
--> statement-breakpoint
CREATE TABLE "retention_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"branch_id" uuid NOT NULL,
	"first_taught_on" date NOT NULL,
	"due_on" date NOT NULL,
	"status" text DEFAULT 'due' NOT NULL,
	"closed_by_user_id" uuid,
	"closed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retention_checks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "retention_checks_group_key" UNIQUE NULLS NOT DISTINCT("tenant_id","concept_id","section_id","batch_id"),
	CONSTRAINT "retention_checks_one_group" CHECK (("retention_checks"."section_id" IS NULL) <> ("retention_checks"."batch_id" IS NULL)),
	CONSTRAINT "retention_checks_status_valid" CHECK ("retention_checks"."status" IN ('due', 'done', 'cancelled') AND ("retention_checks"."status" = 'due') = ("retention_checks"."closed_at" IS NULL) AND ("retention_checks"."closed_at" IS NULL) = ("retention_checks"."closed_by_user_id" IS NULL) AND "retention_checks"."due_on" > "retention_checks"."first_taught_on")
);
--> statement-breakpoint
CREATE TABLE "teacher_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"concept_id" uuid,
	"observed_on" date NOT NULL,
	"note" text NOT NULL,
	"written_by_user_id" uuid NOT NULL,
	"withdrawn_by_user_id" uuid,
	"withdrawn_at" timestamp (3) with time zone,
	"withdraw_reason" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teacher_observations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "teacher_observations_note_valid" CHECK (btrim("teacher_observations"."note") <> '' AND char_length("teacher_observations"."note") <= 600),
	CONSTRAINT "teacher_observations_withdrawn_consistent" CHECK (("teacher_observations"."withdrawn_at" IS NULL) = ("teacher_observations"."withdrawn_by_user_id" IS NULL) AND ("teacher_observations"."withdrawn_at" IS NULL) = ("teacher_observations"."withdraw_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "assistant_usage" DROP CONSTRAINT "assistant_usage_tools_valid";--> statement-breakpoint
ALTER TABLE "education_ai_usage" DROP CONSTRAINT "education_ai_usage_purpose_valid";--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_withdrawn_by_user_id_users_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_attempt_fk" FOREIGN KEY ("tenant_id","attempt_id") REFERENCES "public"."student_attempts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_observation_fk" FOREIGN KEY ("tenant_id","observation_id") REFERENCES "public"."teacher_observations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_retention_fk" FOREIGN KEY ("tenant_id","retention_check_id") REFERENCES "public"."retention_checks"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_settings" ADD CONSTRAINT "insight_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_settings" ADD CONSTRAINT "insight_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_recommendations" ADD CONSTRAINT "learning_recommendations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_recommendations" ADD CONSTRAINT "learning_recommendations_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_recommendations" ADD CONSTRAINT "learning_recommendations_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_recommendations" ADD CONSTRAINT "learning_recommendations_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_recommendations" ADD CONSTRAINT "learning_recommendations_section_fk" FOREIGN KEY ("tenant_id","section_id") REFERENCES "public"."school_sections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_recommendations" ADD CONSTRAINT "learning_recommendations_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_recommendations" ADD CONSTRAINT "learning_recommendations_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconception_summaries" ADD CONSTRAINT "misconception_summaries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconception_summaries" ADD CONSTRAINT "misconception_summaries_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconception_summaries" ADD CONSTRAINT "misconception_summaries_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconception_summaries" ADD CONSTRAINT "misconception_summaries_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconception_summaries" ADD CONSTRAINT "misconception_summaries_section_fk" FOREIGN KEY ("tenant_id","section_id") REFERENCES "public"."school_sections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconception_summaries" ADD CONSTRAINT "misconception_summaries_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconception_summaries" ADD CONSTRAINT "misconception_summaries_activity_fk" FOREIGN KEY ("tenant_id","activity_id") REFERENCES "public"."learning_activities"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rating_suggestions" ADD CONSTRAINT "rating_suggestions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rating_suggestions" ADD CONSTRAINT "rating_suggestions_asked_by_user_id_users_id_fk" FOREIGN KEY ("asked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rating_suggestions" ADD CONSTRAINT "rating_suggestions_attempt_fk" FOREIGN KEY ("tenant_id","attempt_id") REFERENCES "public"."student_attempts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_checks" ADD CONSTRAINT "retention_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_checks" ADD CONSTRAINT "retention_checks_closed_by_user_id_users_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_checks" ADD CONSTRAINT "retention_checks_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_checks" ADD CONSTRAINT "retention_checks_section_fk" FOREIGN KEY ("tenant_id","section_id") REFERENCES "public"."school_sections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_checks" ADD CONSTRAINT "retention_checks_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_observations" ADD CONSTRAINT "teacher_observations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_observations" ADD CONSTRAINT "teacher_observations_written_by_user_id_users_id_fk" FOREIGN KEY ("written_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_observations" ADD CONSTRAINT "teacher_observations_withdrawn_by_user_id_users_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_observations" ADD CONSTRAINT "teacher_observations_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_observations" ADD CONSTRAINT "teacher_observations_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_observations" ADD CONSTRAINT "teacher_observations_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assessment_evidence_practice_key" ON "assessment_evidence" USING btree ("tenant_id","attempt_id") WHERE "assessment_evidence"."evidence_type" = 'practice';--> statement-breakpoint
CREATE UNIQUE INDEX "assessment_evidence_answer_key" ON "assessment_evidence" USING btree ("tenant_id","attempt_id","question_index") WHERE "assessment_evidence"."question_index" IS NOT NULL AND "assessment_evidence"."withdrawn_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "assessment_evidence_retention_key" ON "assessment_evidence" USING btree ("tenant_id","retention_check_id","enrollment_id") WHERE "assessment_evidence"."retention_check_id" IS NOT NULL AND "assessment_evidence"."withdrawn_at" IS NULL;--> statement-breakpoint
CREATE INDEX "assessment_evidence_concept_idx" ON "assessment_evidence" USING btree ("tenant_id","concept_id","enrollment_id");--> statement-breakpoint
CREATE INDEX "assessment_evidence_enrollment_idx" ON "assessment_evidence" USING btree ("tenant_id","enrollment_id");--> statement-breakpoint
CREATE INDEX "learning_recommendations_concept_idx" ON "learning_recommendations" USING btree ("tenant_id","concept_id");--> statement-breakpoint
CREATE INDEX "retention_checks_due_idx" ON "retention_checks" USING btree ("tenant_id","status","due_on");--> statement-breakpoint
CREATE INDEX "teacher_observations_enrollment_idx" ON "teacher_observations" USING btree ("tenant_id","enrollment_id");--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_tools_valid" CHECK (tool_names <@ ARRAY['attendanceSummary', 'absentStudents', 'pendingFees', 'collections', 'examResults', 'pendingApprovals', 'overdueTasks', 'proposeAbsenceAlert', 'proposeTask', 'openScreen', 'explainFeature', 'suggestSettings', 'whatCanYouDo', 'runReport', 'prepareAction', 'studentProfile', 'guardianContact', 'studentStrength', 'newAdmissions', 'batchRoster', 'batchSeats', 'enquiryList', 'dueFollowups', 'applicationsPending', 'admissionsFunnel', 'studentFees', 'feeDefaulters', 'collectionsByMethod', 'outstandingByBranchProgram', 'concessionsActive', 'refundsPending', 'expenses', 'cashbookToday', 'moneyInOut', 'onlinePayments', 'studentAttendance', 'lowAttendance', 'missingRegisters', 'groupAttendanceTrend', 'studentResult', 'studentTrend', 'toppers', 'marksPending', 'resultsUnpublished', 'reportCardsPending', 'staffToday', 'staffContact', 'leaveBalance', 'coverToday', 'teacherOf', 'timetableToday', 'syllabusProgress', 'lessonsToday', 'coverageSummary', 'conceptInsights', 'studentConcepts', 'openRequests', 'familyHistory', 'noticesRecent', 'messageFailures', 'todaySummary', 'monthSummary']::text[] AND cardinality(tool_names) <= 3);--> statement-breakpoint
ALTER TABLE "education_ai_usage" ADD CONSTRAINT "education_ai_usage_purpose_valid" CHECK ("education_ai_usage"."purpose" IN ('structure_note', 'suggest_objectives', 'draft_activity', 'suggest_rating'));--> statement-breakpoint
CREATE TRIGGER insight_settings_set_updated_at BEFORE UPDATE ON insight_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER retention_checks_set_updated_at BEFORE UPDATE ON retention_checks FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER misconception_summaries_set_updated_at BEFORE UPDATE ON misconception_summaries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER learning_recommendations_set_updated_at BEFORE UPDATE ON learning_recommendations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Phase 63 (ADR-0068). Evidence is what a student did on one concept. It must belong to the same student, enrollment
-- and concept as its source (the handed-in attempt, the observation, the retention check), and the concept must be of
-- the enrollment's program. A rating of an open answer needs an answer that waits for the teacher. Evidence never
-- changes: a mistake is withdrawn once, with a reason. It is erased only with its attempt by the practice retention job.
CREATE FUNCTION assessment_evidence_guard() RETURNS trigger AS $$
DECLARE
  enr student_enrollments;
  att student_attempts;
  concept_program uuid;
  activity_concept uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF coalesce(current_setting('app.practice_purge', true), '') <> 'on' OR OLD.attempt_id IS NULL THEN
      RAISE EXCEPTION 'evidence is kept; a mistake is withdrawn with a reason'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'assessment_evidence_kept';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL
      OR (to_jsonb(NEW) - ARRAY['withdrawn_at', 'withdrawn_by_user_id', 'withdraw_reason'])
         IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['withdrawn_at', 'withdrawn_by_user_id', 'withdraw_reason']) THEN
      RAISE EXCEPTION 'evidence never changes; it can only be withdrawn once, with a reason'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'assessment_evidence_frozen';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO enr FROM student_enrollments e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.enrollment_id;
  IF enr.student_id IS DISTINCT FROM NEW.student_id THEN
    RAISE EXCEPTION 'the enrollment belongs to another student'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'assessment_evidence_student_mismatch';
  END IF;
  SELECT c.branch_program_id INTO concept_program FROM concepts c WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.concept_id;
  IF concept_program IS DISTINCT FROM enr.branch_program_id THEN
    RAISE EXCEPTION 'the concept belongs to another program'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'assessment_evidence_program_mismatch';
  END IF;
  IF NEW.attempt_id IS NOT NULL THEN
    SELECT * INTO att FROM student_attempts a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.attempt_id;
    SELECT a.concept_id INTO activity_concept FROM learning_activities a WHERE a.tenant_id = NEW.tenant_id AND a.id = att.activity_id;
    IF att.status IS DISTINCT FROM 'submitted' OR att.enrollment_id IS DISTINCT FROM NEW.enrollment_id
      OR activity_concept IS DISTINCT FROM NEW.concept_id THEN
      RAISE EXCEPTION 'evidence from practice needs a handed-in attempt of this student on this concept'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'assessment_evidence_attempt_mismatch';
    END IF;
    IF NEW.question_index IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM attempt_feedback f WHERE f.tenant_id = NEW.tenant_id AND f.attempt_id = NEW.attempt_id
        AND f.question_index = NEW.question_index AND f.outcome = 'teacher_to_review') THEN
      RAISE EXCEPTION 'only an answer that waits for the teacher can be rated'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'assessment_evidence_not_open';
    END IF;
  END IF;
  IF NEW.observation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM teacher_observations o WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.observation_id
      AND o.enrollment_id = NEW.enrollment_id AND o.concept_id = NEW.concept_id AND o.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'the observation is about another student or concept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'assessment_evidence_observation_mismatch';
  END IF;
  IF NEW.retention_check_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM retention_checks r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.retention_check_id
      AND r.concept_id = NEW.concept_id AND r.status = 'due') THEN
    RAISE EXCEPTION 'the retention check is about another concept or is already closed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'assessment_evidence_check_mismatch';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER assessment_evidence_guard BEFORE INSERT OR UPDATE OR DELETE ON assessment_evidence FOR EACH ROW EXECUTE FUNCTION assessment_evidence_guard();
--> statement-breakpoint
-- An observation is kept as the teacher wrote it; it can only be withdrawn once, with a reason.
CREATE FUNCTION teacher_observations_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'observations are kept; a mistake is withdrawn with a reason'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'teacher_observations_kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM student_enrollments e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.enrollment_id
      AND e.student_id = NEW.student_id) THEN
      RAISE EXCEPTION 'the enrollment belongs to another student'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'teacher_observations_student_mismatch';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL
    OR (to_jsonb(NEW) - ARRAY['withdrawn_at', 'withdrawn_by_user_id', 'withdraw_reason'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['withdrawn_at', 'withdrawn_by_user_id', 'withdraw_reason']) THEN
    RAISE EXCEPTION 'an observation never changes; it can only be withdrawn once, with a reason'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'teacher_observations_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER teacher_observations_guard BEFORE INSERT OR UPDATE OR DELETE ON teacher_observations FOR EACH ROW EXECUTE FUNCTION teacher_observations_guard();
--> statement-breakpoint
-- A decided next step or common mistake is final (a dismissed one stays dismissed); a proposal changes only by being
-- decided. Nothing is deleted.
CREATE FUNCTION insight_decision_guard() RETURNS trigger AS $$
DECLARE
  old_status text;
  frozen text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'decisions on insights are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'insight_decision_kept';
  END IF;
  IF TG_TABLE_NAME = 'learning_recommendations' THEN
    old_status := to_jsonb(OLD) ->> 'status';
    frozen := ARRAY['status', 'final_text', 'reviewed_by_user_id', 'reviewed_at', 'updated_at'];
  ELSE
    old_status := to_jsonb(OLD) ->> 'review_status';
    frozen := ARRAY['review_status', 'pattern', 'reviewed_by_user_id', 'reviewed_at', 'updated_at'];
  END IF;
  IF old_status <> 'proposed' THEN
    RAISE EXCEPTION 'this was already decided and cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'insight_decision_final';
  END IF;
  IF (to_jsonb(NEW) - frozen) IS DISTINCT FROM (to_jsonb(OLD) - frozen) THEN
    RAISE EXCEPTION 'a proposal changes only by being decided'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'insight_decision_identity';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER learning_recommendations_guard BEFORE UPDATE OR DELETE ON learning_recommendations FOR EACH ROW EXECUTE FUNCTION insight_decision_guard();
--> statement-breakpoint
CREATE TRIGGER misconception_summaries_guard BEFORE UPDATE OR DELETE ON misconception_summaries FOR EACH ROW EXECUTE FUNCTION insight_decision_guard();
--> statement-breakpoint
-- A closed retention check stays closed.
CREATE FUNCTION retention_checks_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'retention checks are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'retention_checks_kept';
  END IF;
  IF OLD.status <> 'due' OR (to_jsonb(NEW) - ARRAY['status', 'closed_by_user_id', 'closed_at', 'updated_at'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'closed_by_user_id', 'closed_at', 'updated_at']) THEN
    RAISE EXCEPTION 'a retention check changes only by being closed once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'retention_checks_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER retention_checks_guard BEFORE UPDATE OR DELETE ON retention_checks FOR EACH ROW EXECUTE FUNCTION retention_checks_guard();
--> statement-breakpoint
-- Practice handed in before this phase becomes evidence too: one row per attempt from its checked closed answers.
INSERT INTO assessment_evidence (tenant_id, student_id, enrollment_id, concept_id, evidence_type, result, attempt_id, detail, recorded_at)
SELECT a.tenant_id, a.student_id, a.enrollment_id, act.concept_id, 'practice',
  CASE WHEN c.not_yet = 0 THEN 'understood' WHEN c.understood = 0 THEN 'not_yet' ELSE 'partly' END,
  a.id, jsonb_build_object('understood', c.understood, 'notYet', c.not_yet, 'toReview', c.to_review), a.submitted_at
FROM student_attempts a
JOIN learning_activities act ON act.tenant_id = a.tenant_id AND act.id = a.activity_id
JOIN student_enrollments e ON e.tenant_id = a.tenant_id AND e.id = a.enrollment_id
JOIN concepts k ON k.tenant_id = act.tenant_id AND k.id = act.concept_id AND k.branch_program_id = e.branch_program_id
CROSS JOIN LATERAL (
  SELECT count(*) FILTER (WHERE f.outcome = 'understood')::int AS understood,
    count(*) FILTER (WHERE f.outcome = 'not_yet')::int AS not_yet,
    count(*) FILTER (WHERE f.outcome = 'teacher_to_review')::int AS to_review
  FROM attempt_feedback f WHERE f.tenant_id = a.tenant_id AND f.attempt_id = a.id AND f.question_index IS NOT NULL
) c
WHERE a.status = 'submitted' AND c.understood + c.not_yet > 0;
