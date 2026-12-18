CREATE TABLE "assistant_context" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"slots" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_context_tenant_id_user_id_conversation_id_pk" PRIMARY KEY("tenant_id","user_id","conversation_id"),
	CONSTRAINT "assistant_context_slots_valid" CHECK (jsonb_typeof("assistant_context"."slots") = 'object' AND pg_column_size("assistant_context"."slots") <= 16384)
);
--> statement-breakpoint
CREATE TABLE "assistant_question_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"question" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_question_requests_text_valid" CHECK (char_length("assistant_question_requests"."question") BETWEEN 1 AND 500)
);
--> statement-breakpoint
CREATE TABLE "assistant_recent_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"question" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_recent_questions_text_valid" CHECK (char_length("assistant_recent_questions"."question") BETWEEN 1 AND 500)
);
--> statement-breakpoint
CREATE TABLE "assistant_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"open_directly" boolean DEFAULT false NOT NULL,
	"ai_summary" boolean DEFAULT false NOT NULL,
	"keep_recent" boolean DEFAULT false NOT NULL,
	"collect_requests" boolean DEFAULT false NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_usage" DROP CONSTRAINT "assistant_usage_tools_valid";--> statement-breakpoint
ALTER TABLE "assistant_context" ADD CONSTRAINT "assistant_context_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_context" ADD CONSTRAINT "assistant_context_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_question_requests" ADD CONSTRAINT "assistant_question_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_recent_questions" ADD CONSTRAINT "assistant_recent_questions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_recent_questions" ADD CONSTRAINT "assistant_recent_questions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_context_expiry_idx" ON "assistant_context" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "assistant_question_requests_tenant_idx" ON "assistant_question_requests" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "assistant_recent_questions_user_idx" ON "assistant_recent_questions" USING btree ("tenant_id","user_id","created_at");--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_tools_valid" CHECK (tool_names <@ ARRAY['attendanceSummary', 'absentStudents', 'pendingFees', 'collections', 'examResults', 'pendingApprovals', 'overdueTasks', 'proposeAbsenceAlert', 'proposeTask', 'openScreen', 'explainFeature', 'suggestSettings', 'whatCanYouDo', 'runReport', 'prepareAction', 'studentProfile', 'guardianContact', 'studentStrength', 'newAdmissions', 'batchRoster', 'batchSeats', 'enquiryList', 'dueFollowups', 'applicationsPending', 'admissionsFunnel', 'studentFees', 'feeDefaulters', 'collectionsByMethod', 'outstandingByBranchProgram', 'concessionsActive', 'refundsPending', 'expenses', 'cashbookToday', 'moneyInOut', 'onlinePayments', 'studentAttendance', 'lowAttendance', 'missingRegisters', 'groupAttendanceTrend', 'studentResult', 'studentTrend', 'toppers', 'marksPending', 'resultsUnpublished', 'reportCardsPending', 'staffToday', 'staffContact', 'leaveBalance', 'coverToday', 'teacherOf', 'timetableToday', 'syllabusProgress', 'openRequests', 'familyHistory', 'noticesRecent', 'messageFailures', 'todaySummary', 'monthSummary']::text[] AND cardinality(tool_names) <= 3);--> statement-breakpoint
CREATE TRIGGER assistant_settings_set_updated_at BEFORE UPDATE ON assistant_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER assistant_context_set_updated_at BEFORE UPDATE ON assistant_context FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION assistant_recent_questions_cap() RETURNS trigger AS $$
BEGIN
  -- Recent questions (Phase 52, ADR-0060): at most the last 20 per member, enforced here so no code path keeps more.
  DELETE FROM assistant_recent_questions
  WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id AND id IN (
    SELECT id FROM assistant_recent_questions
    WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id
    ORDER BY created_at DESC, id DESC OFFSET 20
  );
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER assistant_recent_questions_cap AFTER INSERT ON assistant_recent_questions FOR EACH ROW EXECUTE FUNCTION assistant_recent_questions_cap();
