CREATE TABLE "concepts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"syllabus_unit_id" uuid,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "concepts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "concepts_tenant_id_subject_key" UNIQUE("tenant_id","id","subject_id","branch_program_id"),
	CONSTRAINT "concepts_title_valid" CHECK (btrim("concepts"."title") <> '' AND char_length("concepts"."title") <= 150),
	CONSTRAINT "concepts_description_valid" CHECK (char_length("concepts"."description") <= 500)
);
--> statement-breakpoint
CREATE TABLE "education_ai_budgets" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"monthly_limit_micro_usd" bigint DEFAULT 0 NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "education_ai_budgets_limit_valid" CHECK ("education_ai_budgets"."monthly_limit_micro_usd" >= 0 AND "education_ai_budgets"."monthly_limit_micro_usd" <= 1000000000)
);
--> statement-breakpoint
CREATE TABLE "education_ai_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"reserved_micro_usd" bigint DEFAULT 0 NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"error_code" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp (3) with time zone,
	CONSTRAINT "education_ai_usage_purpose_valid" CHECK ("education_ai_usage"."purpose" IN ('structure_note', 'draft_activity')),
	CONSTRAINT "education_ai_usage_status_valid" CHECK ("education_ai_usage"."status" IN ('reserved', 'succeeded', 'failed', 'blocked')),
	CONSTRAINT "education_ai_usage_labels_valid" CHECK ("education_ai_usage"."provider" ~ '^[a-z][a-z0-9_-]{0,29}$' AND char_length("education_ai_usage"."model") BETWEEN 1 AND 100),
	CONSTRAINT "education_ai_usage_amounts_valid" CHECK ("education_ai_usage"."reserved_micro_usd" >= 0 AND "education_ai_usage"."cost_micro_usd" >= 0 AND ("education_ai_usage"."input_tokens" IS NULL OR "education_ai_usage"."input_tokens" >= 0) AND ("education_ai_usage"."output_tokens" IS NULL OR "education_ai_usage"."output_tokens" >= 0)),
	CONSTRAINT "education_ai_usage_error_valid" CHECK ("education_ai_usage"."error_code" IS NULL OR "education_ai_usage"."error_code" ~ '^[a-z0-9_]{1,60}$'),
	CONSTRAINT "education_ai_usage_completion_valid" CHECK (("education_ai_usage"."status" = 'reserved') = ("education_ai_usage"."completed_at" IS NULL) AND ("education_ai_usage"."status" <> 'blocked' OR "education_ai_usage"."cost_micro_usd" = 0))
);
--> statement-breakpoint
CREATE TABLE "lesson_concepts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"record_version" integer NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	"review_status" text NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp (3) with time zone,
	"concept_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_concepts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "lesson_concepts_title_valid" CHECK (btrim("lesson_concepts"."title") <> '' AND char_length("lesson_concepts"."title") <= 150),
	CONSTRAINT "lesson_concepts_description_valid" CHECK (char_length("lesson_concepts"."description") <= 500),
	CONSTRAINT "lesson_concepts_source_valid" CHECK ("lesson_concepts"."source" IN ('teacher', 'ai_draft')),
	CONSTRAINT "lesson_concepts_review_valid" CHECK ("lesson_concepts"."review_status" IN ('pending', 'accepted', 'rejected')
        AND ("lesson_concepts"."review_status" = 'pending') = ("lesson_concepts"."reviewed_at" IS NULL)
        AND ("lesson_concepts"."reviewed_by_user_id" IS NULL) = ("lesson_concepts"."reviewed_at" IS NULL)
        AND ("lesson_concepts"."source" = 'ai_draft' OR "lesson_concepts"."review_status" = 'accepted')
        AND ("lesson_concepts"."concept_id" IS NULL OR "lesson_concepts"."review_status" = 'accepted')),
	CONSTRAINT "lesson_concepts_sort_valid" CHECK ("lesson_concepts"."sort_order" BETWEEN 0 AND 100 AND "lesson_concepts"."record_version" BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "lesson_record_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"original_note" text NOT NULL,
	"language" text NOT NULL,
	"syllabus_unit_id" uuid,
	"reason" text NOT NULL,
	"corrected_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_record_versions_record_version_key" UNIQUE("tenant_id","record_id","version"),
	CONSTRAINT "lesson_record_versions_reason_valid" CHECK (btrim("lesson_record_versions"."reason") <> '' AND char_length("lesson_record_versions"."reason") <= 300)
);
--> statement-breakpoint
CREATE TABLE "lesson_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"subject_id" uuid NOT NULL,
	"taught_on" date NOT NULL,
	"timetable_slot_id" uuid,
	"syllabus_unit_id" uuid,
	"original_note" text NOT NULL,
	"language" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"confirmed_by_user_id" uuid,
	"confirmed_at" timestamp (3) with time zone,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp (3) with time zone,
	"review_note" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_records_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "lesson_records_group_valid" CHECK (("lesson_records"."section_id" IS NULL) <> ("lesson_records"."batch_id" IS NULL)),
	CONSTRAINT "lesson_records_note_valid" CHECK (btrim("lesson_records"."original_note") <> '' AND char_length("lesson_records"."original_note") <= 2000),
	CONSTRAINT "lesson_records_language_valid" CHECK ("lesson_records"."language" IN ('en', 'hi', 'hinglish')),
	CONSTRAINT "lesson_records_status_valid" CHECK ("lesson_records"."status" IN ('draft', 'confirmed', 'corrected')),
	CONSTRAINT "lesson_records_day_valid" CHECK ("lesson_records"."taught_on" >= DATE '2000-01-01'),
	CONSTRAINT "lesson_records_confirmed_valid" CHECK (("lesson_records"."status" = 'draft') = ("lesson_records"."confirmed_at" IS NULL)
        AND ("lesson_records"."confirmed_by_user_id" IS NULL) = ("lesson_records"."confirmed_at" IS NULL)
        AND ("lesson_records"."status" = 'corrected') = ("lesson_records"."version" > 1)
        AND "lesson_records"."version" BETWEEN 1 AND 100),
	CONSTRAINT "lesson_records_review_valid" CHECK (("lesson_records"."reviewed_by_user_id" IS NULL) = ("lesson_records"."reviewed_at" IS NULL)
        AND ("lesson_records"."review_note" IS NULL OR ("lesson_records"."reviewed_at" IS NOT NULL AND char_length("lesson_records"."review_note") <= 500)))
);
--> statement-breakpoint
ALTER TABLE "assistant_usage" DROP CONSTRAINT "assistant_usage_tools_valid";--> statement-breakpoint
ALTER TABLE "concepts" ADD CONSTRAINT "concepts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concepts" ADD CONSTRAINT "concepts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concepts" ADD CONSTRAINT "concepts_subject_fk" FOREIGN KEY ("tenant_id","subject_id","branch_program_id") REFERENCES "public"."subjects"("tenant_id","id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concepts" ADD CONSTRAINT "concepts_unit_fk" FOREIGN KEY ("tenant_id","syllabus_unit_id","subject_id","branch_program_id") REFERENCES "public"."syllabus_units"("tenant_id","id","subject_id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education_ai_budgets" ADD CONSTRAINT "education_ai_budgets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education_ai_budgets" ADD CONSTRAINT "education_ai_budgets_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education_ai_usage" ADD CONSTRAINT "education_ai_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education_ai_usage" ADD CONSTRAINT "education_ai_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_concepts" ADD CONSTRAINT "lesson_concepts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_concepts" ADD CONSTRAINT "lesson_concepts_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_concepts" ADD CONSTRAINT "lesson_concepts_record_fk" FOREIGN KEY ("tenant_id","record_id") REFERENCES "public"."lesson_records"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_concepts" ADD CONSTRAINT "lesson_concepts_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_record_versions" ADD CONSTRAINT "lesson_record_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_record_versions" ADD CONSTRAINT "lesson_record_versions_corrected_by_user_id_users_id_fk" FOREIGN KEY ("corrected_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_record_versions" ADD CONSTRAINT "lesson_record_versions_record_fk" FOREIGN KEY ("tenant_id","record_id") REFERENCES "public"."lesson_records"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_records" ADD CONSTRAINT "lesson_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_records" ADD CONSTRAINT "lesson_records_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_records" ADD CONSTRAINT "lesson_records_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_records" ADD CONSTRAINT "lesson_records_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_records" ADD CONSTRAINT "lesson_records_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_records" ADD CONSTRAINT "lesson_records_section_fk" FOREIGN KEY ("tenant_id","section_id","branch_program_id","branch_id") REFERENCES "public"."school_sections"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_records" ADD CONSTRAINT "lesson_records_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_records" ADD CONSTRAINT "lesson_records_subject_fk" FOREIGN KEY ("tenant_id","subject_id","branch_program_id") REFERENCES "public"."subjects"("tenant_id","id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_records" ADD CONSTRAINT "lesson_records_slot_fk" FOREIGN KEY ("tenant_id","timetable_slot_id") REFERENCES "public"."timetable_slots"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_records" ADD CONSTRAINT "lesson_records_unit_fk" FOREIGN KEY ("tenant_id","syllabus_unit_id","subject_id","branch_program_id") REFERENCES "public"."syllabus_units"("tenant_id","id","subject_id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "concepts_subject_title_lower_key" ON "concepts" USING btree ("tenant_id","subject_id",lower("title"));--> statement-breakpoint
CREATE INDEX "education_ai_usage_month_idx" ON "education_ai_usage" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "lesson_concepts_record_idx" ON "lesson_concepts" USING btree ("tenant_id","record_id","record_version");--> statement-breakpoint
CREATE INDEX "lesson_concepts_concept_idx" ON "lesson_concepts" USING btree ("tenant_id","concept_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lesson_records_slot_day_key" ON "lesson_records" USING btree ("tenant_id","timetable_slot_id","taught_on") WHERE "lesson_records"."timetable_slot_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "lesson_records_day_idx" ON "lesson_records" USING btree ("tenant_id","taught_on");--> statement-breakpoint
CREATE INDEX "lesson_records_section_idx" ON "lesson_records" USING btree ("tenant_id","section_id","subject_id");--> statement-breakpoint
CREATE INDEX "lesson_records_batch_idx" ON "lesson_records" USING btree ("tenant_id","batch_id","subject_id");--> statement-breakpoint
CREATE INDEX "lesson_records_staff_idx" ON "lesson_records" USING btree ("tenant_id","staff_id","taught_on");--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_tools_valid" CHECK (tool_names <@ ARRAY['attendanceSummary', 'absentStudents', 'pendingFees', 'collections', 'examResults', 'pendingApprovals', 'overdueTasks', 'proposeAbsenceAlert', 'proposeTask', 'openScreen', 'explainFeature', 'suggestSettings', 'whatCanYouDo', 'runReport', 'prepareAction', 'studentProfile', 'guardianContact', 'studentStrength', 'newAdmissions', 'batchRoster', 'batchSeats', 'enquiryList', 'dueFollowups', 'applicationsPending', 'admissionsFunnel', 'studentFees', 'feeDefaulters', 'collectionsByMethod', 'outstandingByBranchProgram', 'concessionsActive', 'refundsPending', 'expenses', 'cashbookToday', 'moneyInOut', 'onlinePayments', 'studentAttendance', 'lowAttendance', 'missingRegisters', 'groupAttendanceTrend', 'studentResult', 'studentTrend', 'toppers', 'marksPending', 'resultsUnpublished', 'reportCardsPending', 'staffToday', 'staffContact', 'leaveBalance', 'coverToday', 'teacherOf', 'timetableToday', 'syllabusProgress', 'lessonsToday', 'coverageSummary', 'openRequests', 'familyHistory', 'noticesRecent', 'messageFailures', 'todaySummary', 'monthSummary']::text[] AND cardinality(tool_names) <= 3);--> statement-breakpoint
CREATE TRIGGER concepts_set_updated_at BEFORE UPDATE ON concepts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER lesson_records_set_updated_at BEFORE UPDATE ON lesson_records FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER education_ai_budgets_set_updated_at BEFORE UPDATE ON education_ai_budgets FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Lesson history is kept: records, their earlier versions, concepts and the concept list are never deleted.
CREATE FUNCTION lessons_never_deleted() RETURNS trigger AS $$
BEGIN
  -- Nested, not AND: PL/pgSQL may evaluate both sides, and only lesson_concepts has record_id.
  IF TG_TABLE_NAME = 'lesson_concepts' THEN
    IF EXISTS (SELECT 1 FROM lesson_records r
        WHERE r.tenant_id = OLD.tenant_id AND r.id = OLD.record_id AND r.status = 'draft') THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'lesson records and concepts are kept; correct or archive instead of deleting'
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_kept';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER lesson_records_no_delete BEFORE DELETE ON lesson_records FOR EACH ROW EXECUTE FUNCTION lessons_never_deleted();
--> statement-breakpoint
CREATE TRIGGER lesson_concepts_no_delete BEFORE DELETE ON lesson_concepts FOR EACH ROW EXECUTE FUNCTION lessons_never_deleted();
--> statement-breakpoint
CREATE TRIGGER concepts_no_delete BEFORE DELETE ON concepts FOR EACH ROW EXECUTE FUNCTION lessons_never_deleted();
--> statement-breakpoint
CREATE FUNCTION lesson_record_versions_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'an earlier version of a lesson record never changes'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_record_versions_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER lesson_record_versions_no_change BEFORE UPDATE OR DELETE ON lesson_record_versions FOR EACH ROW EXECUTE FUNCTION lesson_record_versions_frozen();
--> statement-breakpoint
-- A record starts as a draft; who, where, what and when never change; after confirming, the note, language and unit
-- change only as a correction (version + 1, with the earlier version saved); it is confirmed only when no AI concept
-- of its current version waits for the teacher's review.
CREATE FUNCTION lesson_records_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.version <> 1 THEN
      RAISE EXCEPTION 'a lesson record starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_records_transition_invalid';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.staff_id, NEW.branch_program_id, NEW.branch_id, NEW.section_id, NEW.batch_id, NEW.subject_id,
      NEW.taught_on, NEW.timetable_slot_id, NEW.recorded_by_user_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.staff_id, OLD.branch_program_id, OLD.branch_id, OLD.section_id, OLD.batch_id,
      OLD.subject_id, OLD.taught_on, OLD.timetable_slot_id, OLD.recorded_by_user_id) THEN
    RAISE EXCEPTION 'who taught which class, subject and day cannot change; record a new lesson instead'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_records_identity_frozen';
  END IF;
  IF NOT ((NEW.status = OLD.status)
       OR (OLD.status = 'draft' AND NEW.status = 'confirmed')
       OR (OLD.status IN ('confirmed', 'corrected') AND NEW.status = 'corrected')) THEN
    RAISE EXCEPTION 'a lesson record moves draft → confirmed → corrected, never back'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_records_transition_invalid';
  END IF;
  IF OLD.status <> 'draft' AND (NEW.original_note, NEW.language, NEW.syllabus_unit_id, NEW.version)
      IS DISTINCT FROM (OLD.original_note, OLD.language, OLD.syllabus_unit_id, OLD.version) THEN
    IF NEW.version <> OLD.version + 1 OR NEW.status <> 'corrected' OR NOT EXISTS (
        SELECT 1 FROM lesson_record_versions v
        WHERE v.tenant_id = OLD.tenant_id AND v.record_id = OLD.id AND v.version = OLD.version
          AND v.original_note = OLD.original_note) THEN
      RAISE EXCEPTION 'a confirmed lesson changes only as a correction that keeps the earlier version'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_records_history_kept';
    END IF;
  END IF;
  IF OLD.status <> 'draft' AND (NEW.confirmed_by_user_id, NEW.confirmed_at)
      IS DISTINCT FROM (OLD.confirmed_by_user_id, OLD.confirmed_at) THEN
    RAISE EXCEPTION 'who confirmed a lesson and when never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_records_identity_frozen';
  END IF;
  IF NEW.status <> 'draft' AND EXISTS (
      SELECT 1 FROM lesson_concepts c WHERE c.tenant_id = NEW.tenant_id AND c.record_id = NEW.id
        AND c.record_version = NEW.version AND c.review_status = 'pending') THEN
    RAISE EXCEPTION 'review every suggested concept (accept or reject) before confirming'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_records_concepts_unreviewed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER lesson_records_guard BEFORE INSERT OR UPDATE ON lesson_records FOR EACH ROW EXECUTE FUNCTION lesson_records_guard();
--> statement-breakpoint
-- A concept belongs to one version of one record. Once reviewed (or once its record version is no longer a draft
-- being written) it never changes, except that an accepted concept is linked to the institute's concept list once.
CREATE FUNCTION lesson_concepts_guard() RETURNS trigger AS $$
DECLARE
  rec lesson_records;
BEGIN
  SELECT * INTO rec FROM lesson_records r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.record_id FOR SHARE;
  IF TG_OP = 'INSERT' THEN
    IF NEW.record_version <> rec.version OR (rec.status <> 'draft' AND NEW.review_status = 'pending') THEN
      RAISE EXCEPTION 'concepts are added to the current version, and AI suggestions only while it is a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_concepts_frozen';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.record_id, NEW.record_version, NEW.source)
      IS DISTINCT FROM (OLD.tenant_id, OLD.record_id, OLD.record_version, OLD.source) THEN
    RAISE EXCEPTION 'a concept stays with its record and source'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_concepts_frozen';
  END IF;
  IF OLD.review_status <> 'pending' AND (NEW.title, NEW.description, NEW.sort_order, NEW.review_status,
      NEW.reviewed_by_user_id, NEW.reviewed_at)
      IS DISTINCT FROM (OLD.title, OLD.description, OLD.sort_order, OLD.review_status, OLD.reviewed_by_user_id,
      OLD.reviewed_at)
      AND NOT (rec.status = 'draft' AND OLD.source = 'teacher') THEN
    RAISE EXCEPTION 'a reviewed concept does not change; correct the lesson instead'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_concepts_frozen';
  END IF;
  IF OLD.concept_id IS NOT NULL AND NEW.concept_id IS DISTINCT FROM OLD.concept_id THEN
    RAISE EXCEPTION 'a concept''s link to the concept list does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_concepts_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER lesson_concepts_guard BEFORE INSERT OR UPDATE ON lesson_concepts FOR EACH ROW EXECUTE FUNCTION lesson_concepts_guard();
