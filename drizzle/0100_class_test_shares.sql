CREATE TABLE "class_test_share_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"share_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"event" text NOT NULL,
	"channel" text NOT NULL,
	"masked_destination" text,
	"status" text NOT NULL,
	"skip_reason" text,
	"job_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "class_test_share_messages_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "class_test_share_messages_key" UNIQUE("tenant_id","share_id","guardian_id","channel"),
	CONSTRAINT "class_test_share_messages_values_valid" CHECK ("class_test_share_messages"."event" IN ('result', 'result_corrected')
        AND "class_test_share_messages"."channel" IN ('whatsapp', 'email')
        AND "class_test_share_messages"."status" IN ('queued', 'skipped', 'cancelled')
        AND ("class_test_share_messages"."status" = 'skipped') = ("class_test_share_messages"."skip_reason" IS NOT NULL)
        AND ("class_test_share_messages"."status" <> 'queued' OR "class_test_share_messages"."job_id" IS NOT NULL)
        AND ("class_test_share_messages"."skip_reason" IS NULL OR "class_test_share_messages"."skip_reason" ~ '^[a-z0-9_]{1,60}$')
        AND ("class_test_share_messages"."masked_destination" IS NULL OR char_length("class_test_share_messages"."masked_destination") <= 80))
);
--> statement-breakpoint
CREATE TABLE "class_test_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"mark_sheet_id" uuid NOT NULL,
	"examination_subject_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"mark_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" text NOT NULL,
	"absent" boolean NOT NULL,
	"marks" numeric(6, 2),
	"max_marks" numeric(6, 2) NOT NULL,
	"grade" text,
	"passed" boolean,
	"correction_id" uuid,
	"shared_by_user_id" uuid NOT NULL,
	"shared_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"superseded_at" timestamp (3) with time zone,
	"withdrawn_by_user_id" uuid,
	"withdrawn_at" timestamp (3) with time zone,
	"withdraw_reason" text,
	"withdraw_scope" text,
	"allowed_again_by_user_id" uuid,
	"allowed_again_at" timestamp (3) with time zone,
	CONSTRAINT "class_test_shares_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "class_test_shares_version_key" UNIQUE("tenant_id","mark_id","version"),
	CONSTRAINT "class_test_shares_values_valid" CHECK ("class_test_shares"."version" >= 1
        AND "class_test_shares"."status" IN ('shared', 'corrected', 'superseded', 'withdrawn')
        AND "class_test_shares"."absent" = ("class_test_shares"."marks" IS NULL)
        AND ("class_test_shares"."marks" IS NULL OR ("class_test_shares"."marks" >= 0 AND "class_test_shares"."marks" <= "class_test_shares"."max_marks"))
        AND ("class_test_shares"."status" <> 'corrected' OR "class_test_shares"."version" > 1)
        AND ("class_test_shares"."status" = 'superseded') = ("class_test_shares"."superseded_at" IS NOT NULL)),
	CONSTRAINT "class_test_shares_withdrawal_valid" CHECK (("class_test_shares"."status" = 'withdrawn') = ("class_test_shares"."withdrawn_at" IS NOT NULL)
        AND ("class_test_shares"."withdrawn_at" IS NULL) = ("class_test_shares"."withdrawn_by_user_id" IS NULL)
        AND ("class_test_shares"."withdrawn_at" IS NULL) = ("class_test_shares"."withdraw_scope" IS NULL)
        AND ("class_test_shares"."withdraw_scope" IS NULL OR "class_test_shares"."withdraw_scope" IN ('student', 'sheet'))
        AND ("class_test_shares"."withdrawn_at" IS NULL OR char_length(btrim(coalesce("class_test_shares"."withdraw_reason", ''))) BETWEEN 3 AND 300)
        AND ("class_test_shares"."allowed_again_at" IS NULL) = ("class_test_shares"."allowed_again_by_user_id" IS NULL)
        AND ("class_test_shares"."allowed_again_at" IS NULL OR "class_test_shares"."withdrawn_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "class_test_share_messages" ADD CONSTRAINT "class_test_share_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_share_messages" ADD CONSTRAINT "class_test_share_messages_share_fk" FOREIGN KEY ("tenant_id","share_id") REFERENCES "public"."class_test_shares"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_share_messages" ADD CONSTRAINT "class_test_share_messages_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_share_messages" ADD CONSTRAINT "class_test_share_messages_job_fk" FOREIGN KEY ("tenant_id","job_id") REFERENCES "public"."notification_jobs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_shares" ADD CONSTRAINT "class_test_shares_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_shares" ADD CONSTRAINT "class_test_shares_shared_by_user_id_users_id_fk" FOREIGN KEY ("shared_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_shares" ADD CONSTRAINT "class_test_shares_withdrawn_by_user_id_users_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_shares" ADD CONSTRAINT "class_test_shares_allowed_again_by_user_id_users_id_fk" FOREIGN KEY ("allowed_again_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_shares" ADD CONSTRAINT "class_test_shares_sheet_fk" FOREIGN KEY ("tenant_id","mark_sheet_id","examination_subject_id","branch_program_id","branch_id") REFERENCES "public"."mark_sheets"("tenant_id","id","examination_subject_id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_shares" ADD CONSTRAINT "class_test_shares_mark_fk" FOREIGN KEY ("tenant_id","mark_id") REFERENCES "public"."marks"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_shares" ADD CONSTRAINT "class_test_shares_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_shares" ADD CONSTRAINT "class_test_shares_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_test_shares" ADD CONSTRAINT "class_test_shares_correction_fk" FOREIGN KEY ("tenant_id","correction_id") REFERENCES "public"."mark_corrections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "class_test_shares_current_key" ON "class_test_shares" USING btree ("tenant_id","mark_id") WHERE "class_test_shares"."status" IN ('shared', 'corrected');--> statement-breakpoint
CREATE INDEX "class_test_shares_sheet_idx" ON "class_test_shares" USING btree ("tenant_id","mark_sheet_id");--> statement-breakpoint
CREATE INDEX "class_test_shares_enrollment_idx" ON "class_test_shares" USING btree ("tenant_id","enrollment_id");--> statement-breakpoint
ALTER TABLE "class_test_shares" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_scope ON "class_test_shares" USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));--> statement-breakpoint
ALTER TABLE "class_test_share_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_scope ON "class_test_share_messages" USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));--> statement-breakpoint
CREATE TRIGGER class_test_share_messages_set_updated_at BEFORE UPDATE ON class_test_share_messages FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER class_test_shares_no_delete BEFORE DELETE ON class_test_shares FOR EACH ROW EXECUTE FUNCTION results_never_deleted();--> statement-breakpoint
CREATE TRIGGER class_test_share_messages_no_delete BEFORE DELETE ON class_test_share_messages FOR EACH ROW EXECUTE FUNCTION results_never_deleted();--> statement-breakpoint
-- A share (ADR-0089) copies the mark as it is now, on a submitted sheet of a class test whose results are not released.
CREATE FUNCTION class_test_shares_insert_guard() RETURNS trigger AS $$
DECLARE
  exam examinations;
  previous class_test_shares;
BEGIN
  -- FOR SHARE: the type of the examination cannot change while this share is being written.
  SELECT e.* INTO exam FROM examinations e
    JOIN examination_subjects p ON p.tenant_id = e.tenant_id AND p.examination_id = e.id
    WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.examination_subject_id FOR SHARE OF e;
  IF exam.category IS NULL OR exam.category NOT IN ('unit_test', 'chapter_test', 'weekly_test') THEN
    RAISE EXCEPTION 'only a class test is shared before approval'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'class_test_shares_class_test_only';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marks m
    JOIN mark_sheets s ON s.tenant_id = m.tenant_id AND s.id = m.mark_sheet_id
    JOIN examination_subjects p ON p.tenant_id = m.tenant_id AND p.id = m.examination_subject_id
    JOIN student_enrollments e ON e.tenant_id = m.tenant_id AND e.id = m.enrollment_id
    WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.mark_id AND m.mark_sheet_id = NEW.mark_sheet_id
      AND m.enrollment_id = NEW.enrollment_id AND e.student_id = NEW.student_id AND s.status <> 'draft'
      AND p.max_marks = NEW.max_marks
      AND (m.absent, m.marks_obtained) IS NOT DISTINCT FROM (NEW.absent, NEW.marks)) THEN
    RAISE EXCEPTION 'a share is the current mark of a submitted sheet'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'class_test_shares_mark_matches';
  END IF;
  IF EXISTS (
    SELECT 1 FROM result_publications r JOIN mark_sheets s ON s.tenant_id = r.tenant_id AND s.id = NEW.mark_sheet_id
    WHERE r.tenant_id = NEW.tenant_id AND r.examination_id = exam.id
      AND (r.section_id = s.section_id OR r.batch_id = s.batch_id)) THEN
    RAISE EXCEPTION 'released results are not shared again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'class_test_shares_not_released';
  END IF;
  SELECT * INTO previous FROM class_test_shares c
    WHERE c.tenant_id = NEW.tenant_id AND c.mark_id = NEW.mark_id ORDER BY c.version DESC LIMIT 1;
  IF NEW.version <> coalesce(previous.version, 0) + 1 OR NEW.status NOT IN ('shared', 'corrected') THEN
    RAISE EXCEPTION 'share versions follow one another and start current'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'class_test_shares_version_order';
  END IF;
  IF EXISTS (
    SELECT 1 FROM class_test_shares c
    WHERE c.tenant_id = NEW.tenant_id AND c.mark_sheet_id = NEW.mark_sheet_id AND c.status = 'withdrawn'
      AND c.allowed_again_at IS NULL AND (c.mark_id = NEW.mark_id OR c.withdraw_scope = 'sheet')) THEN
    RAISE EXCEPTION 'a withdrawn class test is shared again only once it is allowed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'class_test_shares_withdrawn';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER class_test_shares_insert_guard BEFORE INSERT ON class_test_shares FOR EACH ROW EXECUTE FUNCTION class_test_shares_insert_guard();--> statement-breakpoint
CREATE FUNCTION class_test_shares_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.id, NEW.tenant_id, NEW.mark_sheet_id, NEW.examination_subject_id, NEW.branch_program_id, NEW.branch_id,
      NEW.mark_id, NEW.enrollment_id, NEW.student_id, NEW.version, NEW.absent, NEW.marks, NEW.max_marks, NEW.grade,
      NEW.passed, NEW.correction_id, NEW.shared_by_user_id, NEW.shared_at)
    IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.mark_sheet_id, OLD.examination_subject_id, OLD.branch_program_id,
      OLD.branch_id, OLD.mark_id, OLD.enrollment_id, OLD.student_id, OLD.version, OLD.absent, OLD.marks, OLD.max_marks,
      OLD.grade, OLD.passed, OLD.correction_id, OLD.shared_by_user_id, OLD.shared_at) THEN
    RAISE EXCEPTION 'a shared mark never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'class_test_shares_frozen';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status IN ('shared', 'corrected') AND NEW.status IN ('superseded', 'withdrawn')) THEN
    RAISE EXCEPTION 'a share only moves from current to superseded or withdrawn'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'class_test_shares_transition_invalid';
  END IF;
  IF (OLD.withdrawn_at IS NOT NULL AND (NEW.withdrawn_at, NEW.withdrawn_by_user_id, NEW.withdraw_reason, NEW.withdraw_scope)
        IS DISTINCT FROM (OLD.withdrawn_at, OLD.withdrawn_by_user_id, OLD.withdraw_reason, OLD.withdraw_scope))
     OR (OLD.allowed_again_at IS NOT NULL AND (NEW.allowed_again_at, NEW.allowed_again_by_user_id)
        IS DISTINCT FROM (OLD.allowed_again_at, OLD.allowed_again_by_user_id)) THEN
    RAISE EXCEPTION 'a withdrawal is recorded once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'class_test_shares_transition_invalid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER class_test_shares_guard BEFORE UPDATE ON class_test_shares FOR EACH ROW EXECUTE FUNCTION class_test_shares_guard();--> statement-breakpoint
-- Once a class test has been shared it stays a class test. Examinations that were never shared are not affected.
CREATE FUNCTION examinations_shared_type_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.category IN ('unit_test', 'chapter_test', 'weekly_test')
     AND NEW.category NOT IN ('unit_test', 'chapter_test', 'weekly_test')
     AND EXISTS (
       SELECT 1 FROM class_test_shares c
       JOIN examination_subjects p ON p.tenant_id = c.tenant_id AND p.id = c.examination_subject_id
       WHERE p.tenant_id = OLD.tenant_id AND p.examination_id = OLD.id) THEN
    RAISE EXCEPTION 'a shared class test cannot become a term or final examination'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'examinations_shared_type_fixed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER examinations_shared_type_guard BEFORE UPDATE OF category ON examinations FOR EACH ROW EXECUTE FUNCTION examinations_shared_type_guard();
