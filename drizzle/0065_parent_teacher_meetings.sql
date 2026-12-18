CREATE TABLE "ptm_bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sitting_id" uuid NOT NULL,
	"starts_at" time NOT NULL,
	"student_id" uuid NOT NULL,
	"guardian_id" uuid,
	"status" text DEFAULT 'booked' NOT NULL,
	"from_portal" boolean NOT NULL,
	"booked_by_user_id" uuid NOT NULL,
	"cancelled_at" timestamp (3) with time zone,
	"cancelled_by_user_id" uuid,
	"outcome_note" text,
	"outcome_at" timestamp (3) with time zone,
	"outcome_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ptm_bookings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "ptm_bookings_values_valid" CHECK ("ptm_bookings"."status" IN ('booked', 'cancelled', 'attended', 'no_show')
        AND ("ptm_bookings"."from_portal" = ("ptm_bookings"."guardian_id" IS NOT NULL))
        AND (("ptm_bookings"."status" = 'cancelled') = ("ptm_bookings"."cancelled_at" IS NOT NULL))
        AND (("ptm_bookings"."cancelled_at" IS NULL) = ("ptm_bookings"."cancelled_by_user_id" IS NULL))
        AND (("ptm_bookings"."status" IN ('attended', 'no_show')) = ("ptm_bookings"."outcome_at" IS NOT NULL))
        AND (("ptm_bookings"."outcome_at" IS NULL) = ("ptm_bookings"."outcome_by_user_id" IS NULL))
        AND ("ptm_bookings"."outcome_note" IS NULL OR ("ptm_bookings"."outcome_at" IS NOT NULL AND char_length(btrim("ptm_bookings"."outcome_note")) BETWEEN 1 AND 1000)))
);
--> statement-breakpoint
CREATE TABLE "ptm_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"title" text NOT NULL,
	"held_on" date NOT NULL,
	"slot_minutes" integer NOT NULL,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"opened_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ptm_days_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "ptm_days_values_valid" CHECK (char_length(btrim("ptm_days"."title")) BETWEEN 3 AND 120
        AND "ptm_days"."slot_minutes" BETWEEN 5 AND 60
        AND ("ptm_days"."note" IS NULL OR char_length(btrim("ptm_days"."note")) BETWEEN 1 AND 500)
        AND "ptm_days"."status" IN ('draft', 'open', 'closed', 'cancelled')
        AND ("ptm_days"."status" = 'draft' OR "ptm_days"."status" = 'cancelled' OR "ptm_days"."opened_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "ptm_sittings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"day_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"starts_at" time NOT NULL,
	"ends_at" time NOT NULL,
	"room" text,
	"open_to_all" boolean DEFAULT false NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ptm_sittings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "ptm_sittings_day_staff_key" UNIQUE("tenant_id","day_id","staff_id"),
	CONSTRAINT "ptm_sittings_values_valid" CHECK ("ptm_sittings"."ends_at" > "ptm_sittings"."starts_at"
        AND ("ptm_sittings"."room" IS NULL OR char_length(btrim("ptm_sittings"."room")) BETWEEN 1 AND 60))
);
--> statement-breakpoint
ALTER TABLE "ptm_bookings" ADD CONSTRAINT "ptm_bookings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_bookings" ADD CONSTRAINT "ptm_bookings_booked_by_user_id_users_id_fk" FOREIGN KEY ("booked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_bookings" ADD CONSTRAINT "ptm_bookings_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_bookings" ADD CONSTRAINT "ptm_bookings_outcome_by_user_id_users_id_fk" FOREIGN KEY ("outcome_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_bookings" ADD CONSTRAINT "ptm_bookings_sitting_fk" FOREIGN KEY ("tenant_id","sitting_id") REFERENCES "public"."ptm_sittings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_bookings" ADD CONSTRAINT "ptm_bookings_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_bookings" ADD CONSTRAINT "ptm_bookings_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_days" ADD CONSTRAINT "ptm_days_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_days" ADD CONSTRAINT "ptm_days_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_days" ADD CONSTRAINT "ptm_days_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_sittings" ADD CONSTRAINT "ptm_sittings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_sittings" ADD CONSTRAINT "ptm_sittings_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_sittings" ADD CONSTRAINT "ptm_sittings_day_fk" FOREIGN KEY ("tenant_id","day_id") REFERENCES "public"."ptm_days"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptm_sittings" ADD CONSTRAINT "ptm_sittings_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ptm_bookings_one_per_slot_key" ON "ptm_bookings" USING btree ("tenant_id","sitting_id","starts_at") WHERE "ptm_bookings"."status" <> 'cancelled';--> statement-breakpoint
CREATE UNIQUE INDEX "ptm_bookings_one_per_child_key" ON "ptm_bookings" USING btree ("tenant_id","sitting_id","student_id") WHERE "ptm_bookings"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "ptm_bookings_student_idx" ON "ptm_bookings" USING btree ("tenant_id","student_id");--> statement-breakpoint
CREATE INDEX "ptm_days_branch_idx" ON "ptm_days" USING btree ("tenant_id","branch_id","held_on");--> statement-breakpoint
CREATE INDEX "ptm_sittings_staff_idx" ON "ptm_sittings" USING btree ("tenant_id","staff_id");--> statement-breakpoint
-- Phase 51 (ADR-0059). Parent–teacher meetings: days, teachers' sittings and bookings. Down path (not run
-- automatically): drizzle/down/0065_parent_teacher_meetings.down.sql
CREATE TRIGGER ptm_days_set_updated_at BEFORE UPDATE ON ptm_days FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER ptm_sittings_set_updated_at BEFORE UPDATE ON ptm_sittings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER ptm_bookings_set_updated_at BEFORE UPDATE ON ptm_bookings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A slot is on a sitting's grid: it starts at the sitting's start plus a whole number of slot lengths and ends by the
-- sitting's end. Seconds since midnight, so a slot can never wrap past midnight.
CREATE FUNCTION ptm_slot_on_grid(sitting_start time, sitting_end time, slot_minutes integer, slot time)
RETURNS boolean AS $$
  SELECT extract(epoch FROM slot) >= extract(epoch FROM sitting_start)
     AND extract(epoch FROM slot) + slot_minutes * 60 <= extract(epoch FROM sitting_end)
     AND (extract(epoch FROM slot) - extract(epoch FROM sitting_start))::integer % (slot_minutes * 60) = 0;
$$ LANGUAGE sql IMMUTABLE;
--> statement-breakpoint
CREATE FUNCTION ptm_days_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'meeting days are never deleted; cancel one instead'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_days_never_deleted';
  END IF;
  IF (NEW.tenant_id, NEW.branch_id, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.branch_id, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a meeting day keeps its branch'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_days_identity_frozen';
  END IF;
  IF OLD.status <> 'draft' AND (NEW.held_on, NEW.slot_minutes) IS DISTINCT FROM (OLD.held_on, OLD.slot_minutes) THEN
    RAISE EXCEPTION 'a meeting day keeps its date and slot length once families can see it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_days_schedule_frozen';
  END IF;
  IF OLD.status <> NEW.status AND NOT (
       (OLD.status = 'draft' AND NEW.status IN ('open', 'cancelled'))
    OR (OLD.status = 'open' AND NEW.status IN ('closed', 'cancelled'))
    OR (OLD.status = 'closed' AND NEW.status IN ('open', 'cancelled'))) THEN
    RAISE EXCEPTION 'a meeting day cannot move from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_days_status_flow';
  END IF;
  IF OLD.status = 'cancelled' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a cancelled meeting day is final'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_days_cancelled_final';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER ptm_days_guard BEFORE UPDATE OR DELETE ON ptm_days FOR EACH ROW EXECUTE FUNCTION ptm_days_guard();
--> statement-breakpoint
CREATE FUNCTION ptm_sittings_guard() RETURNS trigger AS $$
DECLARE
  minutes integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.tenant_id, NEW.day_id, NEW.staff_id, NEW.created_by_user_id, NEW.created_at)
       IS DISTINCT FROM (OLD.tenant_id, OLD.day_id, OLD.staff_id, OLD.created_by_user_id, OLD.created_at) THEN
      RAISE EXCEPTION 'a sitting keeps its day and teacher'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_sittings_identity_frozen';
    END IF;
    SELECT d.slot_minutes INTO minutes FROM ptm_days d WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.day_id;
    IF EXISTS (
      SELECT 1 FROM ptm_bookings b
      WHERE b.tenant_id = NEW.tenant_id AND b.sitting_id = NEW.id AND b.status <> 'cancelled'
        AND NOT ptm_slot_on_grid(NEW.starts_at, NEW.ends_at, minutes, b.starts_at)) THEN
      RAISE EXCEPTION 'these hours leave out a booked meeting'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_sittings_keep_bookings';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER ptm_sittings_guard BEFORE UPDATE ON ptm_sittings FOR EACH ROW EXECUTE FUNCTION ptm_sittings_guard();
--> statement-breakpoint
CREATE FUNCTION ptm_bookings_guard() RETURNS trigger AS $$
DECLARE
  sitting record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'meeting bookings are never deleted; cancel one instead'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_bookings_never_deleted';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT s.starts_at, s.ends_at, d.slot_minutes, d.status INTO sitting
    FROM ptm_sittings s JOIN ptm_days d ON d.tenant_id = s.tenant_id AND d.id = s.day_id
    WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.sitting_id;
    IF sitting.status NOT IN ('open', 'closed') THEN
      RAISE EXCEPTION 'this meeting day is not taking bookings'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_bookings_day_open';
    END IF;
    IF NOT ptm_slot_on_grid(sitting.starts_at, sitting.ends_at, sitting.slot_minutes, NEW.starts_at) THEN
      RAISE EXCEPTION 'that time is not one of the teacher''s slots'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_bookings_on_grid';
    END IF;
    IF NEW.status <> 'booked' THEN
      RAISE EXCEPTION 'a new booking starts as booked'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_bookings_status_flow';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.sitting_id, NEW.starts_at, NEW.student_id, NEW.guardian_id, NEW.from_portal,
      NEW.booked_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.sitting_id, OLD.starts_at, OLD.student_id, OLD.guardian_id, OLD.from_portal,
      OLD.booked_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a booking keeps its teacher, time, child and who booked it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_bookings_identity_frozen';
  END IF;
  IF OLD.status = 'cancelled' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a cancelled booking is final'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_bookings_cancelled_final';
  END IF;
  IF OLD.status IN ('attended', 'no_show') AND NEW.status NOT IN ('attended', 'no_show') THEN
    RAISE EXCEPTION 'a meeting that took place keeps its outcome'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ptm_bookings_status_flow';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER ptm_bookings_guard BEFORE INSERT OR UPDATE OR DELETE ON ptm_bookings FOR EACH ROW EXECUTE FUNCTION ptm_bookings_guard();
