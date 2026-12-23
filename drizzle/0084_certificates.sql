CREATE TABLE "certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"issued_on" date NOT NULL,
	"serial" text NOT NULL,
	"verification_code" text NOT NULL,
	"issued_by_user_id" uuid NOT NULL,
	"revoked_at" timestamp (3) with time zone,
	"revoked_reason" text,
	"revoked_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "certificates_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "certificates_serial_key" UNIQUE("tenant_id","serial"),
	CONSTRAINT "certificates_valid" CHECK ("certificates"."kind" IN ('bonafide', 'participation', 'achievement', 'course_completion')
        AND btrim("certificates"."title") <> '' AND char_length("certificates"."title") <= 120
        AND btrim("certificates"."body") <> '' AND char_length("certificates"."body") <= 800
        AND "certificates"."serial" ~ '^CERT-[0-9]{4}-[0-9]{4,}$'
        AND "certificates"."verification_code" ~ '^[A-HJ-NP-Z2-9]{10}$'
        AND ("certificates"."revoked_at" IS NULL) = ("certificates"."revoked_reason" IS NULL)
        AND ("certificates"."revoked_at" IS NULL) = ("certificates"."revoked_by_user_id" IS NULL)
        AND ("certificates"."revoked_reason" IS NULL OR (btrim("certificates"."revoked_reason") <> '' AND char_length("certificates"."revoked_reason") <= 300)))
);
--> statement-breakpoint
CREATE TABLE "document_serials" (
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"year" integer NOT NULL,
	"last" integer NOT NULL,
	CONSTRAINT "document_serials_pkey" PRIMARY KEY("tenant_id","kind","year"),
	CONSTRAINT "document_serials_valid" CHECK ("document_serials"."kind" IN ('certificate', 'id_card') AND "document_serials"."year" BETWEEN 2000 AND 2200 AND "document_serials"."last" >= 1)
);
--> statement-breakpoint
CREATE TABLE "student_id_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"card_number" text NOT NULL,
	"valid_until" date NOT NULL,
	"verification_code" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"ended_reason" text,
	"issued_by_user_id" uuid NOT NULL,
	"issued_on" date NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_id_cards_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "student_id_cards_number_key" UNIQUE("tenant_id","card_number"),
	CONSTRAINT "student_id_cards_valid" CHECK ("student_id_cards"."status" IN ('active', 'replaced', 'revoked')
        AND "student_id_cards"."card_number" ~ '^ID-[0-9]{4}-[0-9]{4,}$'
        AND "student_id_cards"."verification_code" ~ '^[A-HJ-NP-Z2-9]{10}$'
        AND "student_id_cards"."valid_until" > "student_id_cards"."issued_on"
        AND ("student_id_cards"."status" = 'active') = ("student_id_cards"."ended_reason" IS NULL)
        AND ("student_id_cards"."ended_reason" IS NULL OR (btrim("student_id_cards"."ended_reason") <> '' AND char_length("student_id_cards"."ended_reason") <= 300)))
);
--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_serials" ADD CONSTRAINT "document_serials_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_id_cards" ADD CONSTRAINT "student_id_cards_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_id_cards" ADD CONSTRAINT "student_id_cards_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_id_cards" ADD CONSTRAINT "student_id_cards_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_id_cards" ADD CONSTRAINT "student_id_cards_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "certificates_code_key" ON "certificates" USING btree ("verification_code");--> statement-breakpoint
CREATE INDEX "certificates_student_idx" ON "certificates" USING btree ("tenant_id","student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_id_cards_code_key" ON "student_id_cards" USING btree ("verification_code");--> statement-breakpoint
CREATE UNIQUE INDEX "student_id_cards_active_key" ON "student_id_cards" USING btree ("tenant_id","student_id") WHERE "student_id_cards"."status" = 'active';--> statement-breakpoint
-- Phase 75 (ADR-0080): hand-written rules below.
CREATE TRIGGER certificates_set_updated_at BEFORE UPDATE ON certificates FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER student_id_cards_set_updated_at BEFORE UPDATE ON student_id_cards FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- An issued certificate never changes except to be revoked, once; it is never deleted.
CREATE FUNCTION certificates_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'certificates are revoked, not deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'certificates_kept';
  END IF;
  IF OLD.revoked_at IS NOT NULL
     OR (to_jsonb(NEW) - 'revoked_at' - 'revoked_reason' - 'revoked_by_user_id' - 'updated_at')
        IS DISTINCT FROM (to_jsonb(OLD) - 'revoked_at' - 'revoked_reason' - 'revoked_by_user_id' - 'updated_at') THEN
    RAISE EXCEPTION 'an issued certificate is only revoked'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'certificates_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER certificates_guard BEFORE UPDATE OR DELETE ON certificates FOR EACH ROW EXECUTE FUNCTION certificates_guard();
--> statement-breakpoint
-- An ID card only ends (replaced or revoked), once; it is never deleted.
CREATE FUNCTION student_id_cards_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ID cards are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'student_id_cards_kept';
  END IF;
  IF OLD.status <> 'active'
     OR (to_jsonb(NEW) - 'status' - 'ended_reason' - 'updated_at')
        IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'ended_reason' - 'updated_at') THEN
    RAISE EXCEPTION 'an ID card is only replaced or revoked'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'student_id_cards_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER student_id_cards_guard BEFORE UPDATE OR DELETE ON student_id_cards FOR EACH ROW EXECUTE FUNCTION student_id_cards_guard();
