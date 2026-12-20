CREATE TABLE "attempt_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"question_index" integer,
	"outcome" text,
	"feedback_text" text NOT NULL,
	"feedback_source" text NOT NULL,
	"written_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attempt_feedback_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "attempt_feedback_slot_key" UNIQUE NULLS NOT DISTINCT("tenant_id","attempt_id","question_index","feedback_source"),
	CONSTRAINT "attempt_feedback_source_valid" CHECK ("attempt_feedback"."feedback_source" IN ('reviewed_activity', 'teacher_written', 'encouragement_bank')),
	CONSTRAINT "attempt_feedback_outcome_valid" CHECK ("attempt_feedback"."outcome" IS NULL OR "attempt_feedback"."outcome" IN ('understood', 'not_yet', 'teacher_to_review')),
	CONSTRAINT "attempt_feedback_text_valid" CHECK (btrim("attempt_feedback"."feedback_text") <> '' AND char_length("attempt_feedback"."feedback_text") <= 600),
	CONSTRAINT "attempt_feedback_index_valid" CHECK ("attempt_feedback"."question_index" IS NULL OR ("attempt_feedback"."question_index" >= 0 AND "attempt_feedback"."question_index" < 20)),
	CONSTRAINT "attempt_feedback_writer_consistent" CHECK (("attempt_feedback"."feedback_source" = 'teacher_written') = ("attempt_feedback"."written_by_user_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "practice_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"retention_months" integer,
	"updated_by_user_id" uuid NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_settings_retention_valid" CHECK ("practice_settings"."retention_months" IS NULL OR "practice_settings"."retention_months" BETWEEN 1 AND 120)
);
--> statement-breakpoint
CREATE TABLE "student_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"responses" jsonb NOT NULL,
	"current_index" integer DEFAULT 0 NOT NULL,
	"hints_shown" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"logged_in_user_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"started_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_attempts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "student_attempts_idempotency_key" UNIQUE("tenant_id","enrollment_id","activity_id","idempotency_key"),
	CONSTRAINT "student_attempts_source_valid" CHECK ("student_attempts"."source" IN ('student', 'guardian_helped', 'teacher_entered')),
	CONSTRAINT "student_attempts_status_valid" CHECK ("student_attempts"."status" IN ('in_progress', 'submitted')),
	CONSTRAINT "student_attempts_responses_valid" CHECK (jsonb_typeof("student_attempts"."responses") = 'array' AND jsonb_array_length("student_attempts"."responses") BETWEEN 1 AND 20 AND pg_column_size("student_attempts"."responses") <= 32768),
	CONSTRAINT "student_attempts_hints_valid" CHECK (jsonb_typeof("student_attempts"."hints_shown") = 'array' AND jsonb_array_length("student_attempts"."hints_shown") <= 20),
	CONSTRAINT "student_attempts_index_valid" CHECK ("student_attempts"."current_index" >= 0 AND "student_attempts"."current_index" < 20),
	CONSTRAINT "student_attempts_key_valid" CHECK (char_length("student_attempts"."idempotency_key") BETWEEN 8 AND 100),
	CONSTRAINT "student_attempts_submitted_consistent" CHECK (("student_attempts"."status" = 'submitted') = ("student_attempts"."submitted_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "attempt_feedback" ADD CONSTRAINT "attempt_feedback_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt_feedback" ADD CONSTRAINT "attempt_feedback_written_by_user_id_users_id_fk" FOREIGN KEY ("written_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt_feedback" ADD CONSTRAINT "attempt_feedback_attempt_fk" FOREIGN KEY ("tenant_id","attempt_id") REFERENCES "public"."student_attempts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_settings" ADD CONSTRAINT "practice_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_settings" ADD CONSTRAINT "practice_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_attempts" ADD CONSTRAINT "student_attempts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_attempts" ADD CONSTRAINT "student_attempts_logged_in_user_id_users_id_fk" FOREIGN KEY ("logged_in_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_attempts" ADD CONSTRAINT "student_attempts_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_attempts" ADD CONSTRAINT "student_attempts_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_attempts" ADD CONSTRAINT "student_attempts_activity_fk" FOREIGN KEY ("tenant_id","activity_id") REFERENCES "public"."learning_activities"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempt_feedback_attempt_idx" ON "attempt_feedback" USING btree ("tenant_id","attempt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_attempts_one_open_key" ON "student_attempts" USING btree ("tenant_id","enrollment_id","activity_id") WHERE "student_attempts"."status" = 'in_progress' AND "student_attempts"."source" <> 'teacher_entered';--> statement-breakpoint
CREATE INDEX "student_attempts_student_idx" ON "student_attempts" USING btree ("tenant_id","student_id");--> statement-breakpoint
CREATE INDEX "student_attempts_activity_idx" ON "student_attempts" USING btree ("tenant_id","activity_id");--> statement-breakpoint
CREATE TRIGGER student_attempts_set_updated_at BEFORE UPDATE ON student_attempts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER attempt_feedback_set_updated_at BEFORE UPDATE ON attempt_feedback FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER practice_settings_set_updated_at BEFORE UPDATE ON practice_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Phase 62 (ADR-0067). An attempt is evidence of what a student did, so it is kept: it is erased only by the retention
-- job (which sets app.practice_purge for its own transaction) or with the student's record. It starts only on a
-- published activity that has questions, for an active enrollment of that student whose current class or batch the
-- activity was published to, and has one answer slot per question. Once handed in it never changes.
CREATE FUNCTION student_attempts_guard() RETURNS trigger AS $$
DECLARE
  act learning_activities;
  enr student_enrollments;
  question_count integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF coalesce(current_setting('app.practice_purge', true), '') <> 'on' THEN
      RAISE EXCEPTION 'attempts are kept; they are erased only by the retention rule'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_kept';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO act FROM learning_activities a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.activity_id;
    IF act.status IS DISTINCT FROM 'published' THEN
      RAISE EXCEPTION 'only a published activity can be practised'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_not_published';
    END IF;
    IF act.type NOT IN ('question_set', 'guided_practice', 'offline_worksheet') THEN
      RAISE EXCEPTION 'this activity has no questions to answer'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_no_questions';
    END IF;
    IF act.type = 'offline_worksheet' AND NEW.source <> 'teacher_entered' THEN
      RAISE EXCEPTION 'a printed worksheet is answered on paper and typed in by a teacher'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_offline_only';
    END IF;
    question_count := jsonb_array_length(act.content -> 'questions');
    IF jsonb_array_length(NEW.responses) <> question_count OR NEW.current_index >= question_count THEN
      RAISE EXCEPTION 'one answer slot per question is needed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_responses_shape';
    END IF;
    SELECT * INTO enr FROM student_enrollments e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.enrollment_id;
    IF enr.student_id IS DISTINCT FROM NEW.student_id THEN
      RAISE EXCEPTION 'the enrollment belongs to another student'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_student_mismatch';
    END IF;
    IF enr.status <> 'active' THEN
      RAISE EXCEPTION 'only an active enrollment can practise'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_enrollment_inactive';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM activity_assignments a
      WHERE a.tenant_id = NEW.tenant_id AND a.activity_id = NEW.activity_id
        AND (
          a.section_id IN (SELECT p.section_id FROM enrollment_placements p
                           WHERE p.tenant_id = NEW.tenant_id AND p.enrollment_id = NEW.enrollment_id AND p.ended_at IS NULL)
          OR a.batch_id IN (SELECT b.batch_id FROM enrollment_batch_assignments b
                            WHERE b.tenant_id = NEW.tenant_id AND b.enrollment_id = NEW.enrollment_id AND b.ended_at IS NULL)
        )) THEN
      RAISE EXCEPTION 'this activity was not published to the student''s class or batch'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_not_assigned';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.student_id, NEW.enrollment_id, NEW.activity_id, NEW.source, NEW.logged_in_user_id, NEW.idempotency_key, NEW.started_at)
    IS DISTINCT FROM (OLD.tenant_id, OLD.student_id, OLD.enrollment_id, OLD.activity_id, OLD.source, OLD.logged_in_user_id, OLD.idempotency_key, OLD.started_at) THEN
    RAISE EXCEPTION 'who, what and when of an attempt cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_identity_frozen';
  END IF;
  IF OLD.status = 'submitted' AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RAISE EXCEPTION 'a handed-in attempt cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_submitted_frozen';
  END IF;
  IF jsonb_array_length(NEW.responses) <> jsonb_array_length(OLD.responses) THEN
    RAISE EXCEPTION 'one answer slot per question is needed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'student_attempts_responses_shape';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER student_attempts_guard BEFORE INSERT OR UPDATE OR DELETE ON student_attempts FOR EACH ROW EXECUTE FUNCTION student_attempts_guard();
--> statement-breakpoint
-- What a child is shown after an answer comes only from three places. Feedback on a mistake must be word for word the
-- feedback the teacher reviewed for that question; encouragement and "your teacher will read this" come from the fixed
-- bank in code; the third is a named teacher's own words. Feedback on a question is replaced while the attempt is open
-- (the student answers again); once handed in only a teacher can add a comment.
CREATE FUNCTION attempt_feedback_guard() RETURNS trigger AS $$
DECLARE
  attempt student_attempts;
  reviewed text;
  target attempt_feedback;
BEGIN
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT * INTO attempt FROM student_attempts a WHERE a.tenant_id = target.tenant_id AND a.id = target.attempt_id;
  IF TG_OP = 'DELETE' THEN
    IF coalesce(current_setting('app.practice_purge', true), '') = 'on' THEN
      RETURN OLD;
    END IF;
    IF attempt.status = 'in_progress' AND OLD.feedback_source <> 'teacher_written' AND OLD.question_index IS NOT NULL THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'feedback on a handed-in attempt is kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attempt_feedback_kept';
  END IF;
  IF NEW.feedback_source = 'reviewed_activity' THEN
    IF NEW.question_index IS NULL OR NEW.outcome IS DISTINCT FROM 'not_yet' THEN
      RAISE EXCEPTION 'reviewed feedback belongs to one question that is not understood yet'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'attempt_feedback_reviewed_shape';
    END IF;
    SELECT a.content -> 'questions' -> NEW.question_index ->> 'feedback' INTO reviewed
      FROM learning_activities a WHERE a.tenant_id = attempt.tenant_id AND a.id = attempt.activity_id;
    IF reviewed IS DISTINCT FROM NEW.feedback_text THEN
      RAISE EXCEPTION 'feedback must be the text the teacher reviewed for this question'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'attempt_feedback_not_reviewed';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND attempt.status = 'submitted' AND NEW.feedback_source <> 'teacher_written' AND NEW.question_index IS NOT NULL THEN
    RAISE EXCEPTION 'a handed-in attempt cannot get new automatic feedback'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attempt_feedback_submitted_frozen';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.tenant_id, NEW.attempt_id, NEW.question_index, NEW.feedback_source)
      IS DISTINCT FROM (OLD.tenant_id, OLD.attempt_id, OLD.question_index, OLD.feedback_source) THEN
      RAISE EXCEPTION 'feedback cannot move to another attempt, question or source'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'attempt_feedback_identity_frozen';
    END IF;
    IF attempt.status = 'submitted' AND OLD.feedback_source <> 'teacher_written' AND OLD.question_index IS NOT NULL THEN
      RAISE EXCEPTION 'feedback on a handed-in attempt cannot change'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'attempt_feedback_submitted_frozen';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attempt_feedback_guard BEFORE INSERT OR UPDATE OR DELETE ON attempt_feedback FOR EACH ROW EXECUTE FUNCTION attempt_feedback_guard();
