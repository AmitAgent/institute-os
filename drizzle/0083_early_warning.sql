CREATE TABLE "early_warning_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"raised_on" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"review_note" text,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "early_warning_flags_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "early_warning_flags_valid" CHECK ("early_warning_flags"."kind" IN ('attendance_low', 'consecutive_absences', 'marks_drop')
        AND "early_warning_flags"."status" IN ('open', 'action_taken', 'no_action', 'dismissed')
        AND jsonb_typeof("early_warning_flags"."evidence") = 'object' AND "early_warning_flags"."evidence" ->> 'kind' = "early_warning_flags"."kind"
        AND pg_column_size("early_warning_flags"."evidence") <= 8192
        AND ("early_warning_flags"."status" = 'open') = ("early_warning_flags"."reviewed_at" IS NULL)
        AND ("early_warning_flags"."reviewed_at" IS NULL) = ("early_warning_flags"."reviewed_by_user_id" IS NULL)
        AND ("early_warning_flags"."review_note" IS NULL OR char_length("early_warning_flags"."review_note") <= 500)
        AND ("early_warning_flags"."status" IN ('open', 'dismissed') OR ("early_warning_flags"."review_note" IS NOT NULL AND btrim("early_warning_flags"."review_note") <> '')))
);
--> statement-breakpoint
CREATE TABLE "early_warning_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"attendance_days" integer NOT NULL,
	"attendance_below_percent" integer NOT NULL,
	"min_sessions" integer NOT NULL,
	"consecutive_absences" integer NOT NULL,
	"marks_drop_percent" integer NOT NULL,
	"changed_by_user_id" uuid NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "early_warning_settings_valid" CHECK ("early_warning_settings"."attendance_days" BETWEEN 7 AND 180
        AND "early_warning_settings"."attendance_below_percent" BETWEEN 10 AND 100
        AND "early_warning_settings"."min_sessions" BETWEEN 1 AND 200
        AND "early_warning_settings"."consecutive_absences" BETWEEN 2 AND 30
        AND "early_warning_settings"."marks_drop_percent" BETWEEN 5 AND 100)
);
--> statement-breakpoint
ALTER TABLE "early_warning_flags" ADD CONSTRAINT "early_warning_flags_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "early_warning_flags" ADD CONSTRAINT "early_warning_flags_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "early_warning_flags" ADD CONSTRAINT "early_warning_flags_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "early_warning_flags" ADD CONSTRAINT "early_warning_flags_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "early_warning_settings" ADD CONSTRAINT "early_warning_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "early_warning_settings" ADD CONSTRAINT "early_warning_settings_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "early_warning_flags_open_key" ON "early_warning_flags" USING btree ("tenant_id","enrollment_id","kind") WHERE "early_warning_flags"."status" = 'open';--> statement-breakpoint
CREATE INDEX "early_warning_flags_branch_idx" ON "early_warning_flags" USING btree ("tenant_id","branch_id","status");--> statement-breakpoint
-- Phase 74 (ADR-0079): hand-written rules below.
CREATE TRIGGER early_warning_settings_set_updated_at BEFORE UPDATE ON early_warning_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER early_warning_flags_set_updated_at BEFORE UPDATE ON early_warning_flags FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A flag and its evidence never change; it is reviewed once (open -> closed) and never deleted.
CREATE FUNCTION early_warning_flags_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'early-warning flags are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'early_warning_flags_kept';
  END IF;
  IF OLD.status <> 'open'
     OR (to_jsonb(NEW) - 'status' - 'review_note' - 'reviewed_by_user_id' - 'reviewed_at' - 'updated_at')
        IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'review_note' - 'reviewed_by_user_id' - 'reviewed_at' - 'updated_at') THEN
    RAISE EXCEPTION 'an early-warning flag is only reviewed, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'early_warning_flags_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER early_warning_flags_guard BEFORE UPDATE OR DELETE ON early_warning_flags FOR EACH ROW EXECUTE FUNCTION early_warning_flags_guard();
