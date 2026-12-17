CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"half_day" boolean DEFAULT false NOT NULL,
	"halves" integer NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"decided_by_user_id" uuid,
	"decided_at" timestamp (3) with time zone,
	"decision_note" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_requests_values_valid" CHECK ("leave_requests"."ends_on" >= "leave_requests"."starts_on" AND "leave_requests"."starts_on" >= DATE '2000-01-01'
        AND (NOT "leave_requests"."half_day" OR "leave_requests"."ends_on" = "leave_requests"."starts_on")
        AND "leave_requests"."halves" = CASE WHEN "leave_requests"."half_day" THEN 1 ELSE 2 * ("leave_requests"."ends_on" - "leave_requests"."starts_on" + 1) END
        AND "leave_requests"."ends_on" - "leave_requests"."starts_on" <= 365
        AND char_length(btrim("leave_requests"."reason")) BETWEEN 3 AND 500),
	CONSTRAINT "leave_requests_status_valid" CHECK ("leave_requests"."status" IN ('requested', 'approved', 'rejected', 'cancelled')
        AND ("leave_requests"."status" IN ('approved', 'rejected')) <= ("leave_requests"."decided_by_user_id" IS NOT NULL)
        AND (("leave_requests"."decided_by_user_id" IS NULL) = ("leave_requests"."decided_at" IS NULL))
        AND ("leave_requests"."decision_note" IS NULL OR char_length("leave_requests"."decision_note") BETWEEN 1 AND 500)),
	CONSTRAINT "leave_requests_not_self" CHECK ("leave_requests"."decided_by_user_id" IS NULL OR "leave_requests"."decided_by_user_id" <> "leave_requests"."requested_by_user_id")
);
--> statement-breakpoint
CREATE TABLE "leave_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"yearly_allowance_halves" integer,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_types_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_types_values_valid" CHECK (char_length(btrim("leave_types"."name")) BETWEEN 1 AND 60
        AND ("leave_types"."yearly_allowance_halves" IS NULL OR "leave_types"."yearly_allowance_halves" BETWEEN 0 AND 730))
);
--> statement-breakpoint
CREATE TABLE "staff_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"day" date NOT NULL,
	"status" text NOT NULL,
	"note" text,
	"self_marked" boolean DEFAULT false NOT NULL,
	"leave_request_id" uuid,
	"marked_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_attendance_day_key" UNIQUE("tenant_id","staff_id","day"),
	CONSTRAINT "staff_attendance_values_valid" CHECK ("staff_attendance"."status" IN ('present', 'absent', 'half_day', 'leave')
        AND ("staff_attendance"."note" IS NULL OR char_length("staff_attendance"."note") BETWEEN 1 AND 300)
        AND ("staff_attendance"."leave_request_id" IS NULL OR "staff_attendance"."status" IN ('leave', 'half_day')))
);
--> statement-breakpoint
ALTER TABLE "teacher_assignments" DROP CONSTRAINT "teacher_assignments_kind_valid";--> statement-breakpoint
ALTER TABLE "teacher_assignments" DROP CONSTRAINT "teacher_assignments_kind_shape";--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD COLUMN "leave_request_id" uuid;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_type_fk" FOREIGN KEY ("tenant_id","type_id") REFERENCES "public"."leave_types"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_marked_by_user_id_users_id_fk" FOREIGN KEY ("marked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_leave_fk" FOREIGN KEY ("tenant_id","leave_request_id") REFERENCES "public"."leave_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leave_requests_staff_idx" ON "leave_requests" USING btree ("tenant_id","staff_id","starts_on");--> statement-breakpoint
CREATE INDEX "leave_requests_status_idx" ON "leave_requests" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_types_name_key" ON "leave_types" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE INDEX "staff_attendance_branch_day_idx" ON "staff_attendance" USING btree ("tenant_id","branch_id","day");--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_leave_fk" FOREIGN KEY ("tenant_id","leave_request_id") REFERENCES "public"."leave_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_kind_valid" CHECK ("teacher_assignments"."kind" IN ('class_teacher', 'subject_teacher', 'substitute'));--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_kind_shape" CHECK (("teacher_assignments"."kind" = 'class_teacher' AND "teacher_assignments"."section_id" IS NOT NULL AND "teacher_assignments"."subject_id" IS NULL AND "teacher_assignments"."leave_request_id" IS NULL)
          OR ("teacher_assignments"."kind" = 'subject_teacher' AND "teacher_assignments"."subject_id" IS NOT NULL AND "teacher_assignments"."leave_request_id" IS NULL)
          OR ("teacher_assignments"."kind" = 'substitute' AND "teacher_assignments"."leave_request_id" IS NOT NULL AND "teacher_assignments"."ends_on" IS NOT NULL));--> statement-breakpoint
-- Hand-written (Phase 44, ADR-0052). Leave: no deletes; dates, type, reason and staff never change; status moves only
-- requested -> approved | rejected | cancelled and approved -> cancelled; one person's live leave never overlaps.
CREATE FUNCTION leave_requests_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'leave is never deleted: reject or cancel it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'leave_requests_no_delete';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'requested' THEN
      RAISE EXCEPTION 'leave starts as requested'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'leave_requests_status_order';
    END IF;
    IF (SELECT s.home_branch_id FROM staff s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.staff_id)
       IS DISTINCT FROM NEW.branch_id THEN
      RAISE EXCEPTION 'leave belongs to the staff member''s home branch'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'leave_requests_home_branch';
    END IF;
  ELSE
    IF (NEW.tenant_id, NEW.staff_id, NEW.branch_id, NEW.type_id, NEW.starts_on, NEW.ends_on, NEW.half_day, NEW.halves,
        NEW.reason, NEW.requested_by_user_id, NEW.created_at)
       IS DISTINCT FROM
       (OLD.tenant_id, OLD.staff_id, OLD.branch_id, OLD.type_id, OLD.starts_on, OLD.ends_on, OLD.half_day, OLD.halves,
        OLD.reason, OLD.requested_by_user_id, OLD.created_at) THEN
      RAISE EXCEPTION 'leave dates and reason never change: cancel and ask again'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'leave_requests_frozen';
    END IF;
    IF NOT ((OLD.status = 'requested' AND NEW.status IN ('approved', 'rejected', 'cancelled'))
         OR (OLD.status = 'approved' AND NEW.status = 'cancelled'
             AND (NEW.decided_by_user_id, NEW.decided_at) IS NOT DISTINCT FROM (OLD.decided_by_user_id, OLD.decided_at))) THEN
      RAISE EXCEPTION 'leave cannot go from % to %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation', CONSTRAINT = 'leave_requests_status_order';
    END IF;
  END IF;
  IF NEW.status IN ('requested', 'approved') THEN
    PERFORM 1 FROM staff s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.staff_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM leave_requests r
        WHERE r.tenant_id = NEW.tenant_id AND r.staff_id = NEW.staff_id AND r.id <> NEW.id
          AND r.status IN ('requested', 'approved')
          AND r.starts_on <= NEW.ends_on AND r.ends_on >= NEW.starts_on) THEN
      RAISE EXCEPTION 'this leave overlaps other leave of the same person'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'leave_requests_no_overlap';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER leave_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON leave_requests
  FOR EACH ROW EXECUTE FUNCTION leave_requests_guard();
--> statement-breakpoint
CREATE TRIGGER leave_requests_set_updated_at BEFORE UPDATE ON leave_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION leave_types_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'leave types are archived, never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'leave_types_no_delete';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER leave_types_no_delete BEFORE DELETE ON leave_types
  FOR EACH ROW EXECUTE FUNCTION leave_types_no_delete();
--> statement-breakpoint
CREATE TRIGGER leave_types_set_updated_at BEFORE UPDATE ON leave_types
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION staff_attendance_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'staff attendance is corrected, never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'staff_attendance_no_delete';
  END IF;
  IF (NEW.tenant_id, NEW.staff_id, NEW.day, NEW.created_at) IS DISTINCT FROM (OLD.tenant_id, OLD.staff_id, OLD.day, OLD.created_at) THEN
    RAISE EXCEPTION 'only the status and note of a day change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'staff_attendance_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER staff_attendance_guard BEFORE UPDATE OR DELETE ON staff_attendance
  FOR EACH ROW EXECUTE FUNCTION staff_attendance_guard();
--> statement-breakpoint
CREATE TRIGGER staff_attendance_set_updated_at BEFORE UPDATE ON staff_attendance
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A substitute covers APPROVED leave of someone else, inside the leave's dates, and its leave link never changes.
CREATE FUNCTION teacher_assignments_substitute_guard() RETURNS trigger AS $$
DECLARE
  l record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.leave_request_id IS DISTINCT FROM OLD.leave_request_id THEN
      RAISE EXCEPTION 'a substitute''s leave never changes'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'teacher_assignments_end_only';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.kind <> 'substitute' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO l FROM leave_requests r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.leave_request_id;
  IF l.status IS DISTINCT FROM 'approved' OR NEW.starts_on < l.starts_on OR NEW.ends_on > l.ends_on
     OR l.staff_id = NEW.staff_id THEN
    RAISE EXCEPTION 'a substitute covers approved leave of someone else, within its dates'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'teacher_assignments_substitute_leave';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER teacher_assignments_substitute_guard BEFORE INSERT OR UPDATE ON teacher_assignments
  FOR EACH ROW EXECUTE FUNCTION teacher_assignments_substitute_guard();
