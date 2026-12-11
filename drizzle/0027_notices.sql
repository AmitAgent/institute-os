CREATE TABLE "notice_audiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"notice_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"branch_id" uuid,
	"program_id" uuid,
	"class_id" uuid,
	"section_id" uuid,
	"batch_id" uuid,
	"guardian_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notice_audiences_target_key" UNIQUE NULLS NOT DISTINCT("tenant_id","notice_id","scope","branch_id","program_id","class_id","section_id","batch_id","guardian_id"),
	CONSTRAINT "notice_audiences_shape" CHECK (num_nonnulls("notice_audiences"."branch_id", "notice_audiences"."program_id", "notice_audiences"."class_id", "notice_audiences"."section_id", "notice_audiences"."batch_id", "notice_audiences"."guardian_id")
            = CASE WHEN "notice_audiences"."scope" = 'institute' THEN 0 ELSE 1 END
          AND ("notice_audiences"."scope" <> 'branch' OR "notice_audiences"."branch_id" IS NOT NULL)
          AND ("notice_audiences"."scope" <> 'program' OR "notice_audiences"."program_id" IS NOT NULL)
          AND ("notice_audiences"."scope" <> 'class' OR "notice_audiences"."class_id" IS NOT NULL)
          AND ("notice_audiences"."scope" <> 'section' OR "notice_audiences"."section_id" IS NOT NULL)
          AND ("notice_audiences"."scope" <> 'batch' OR "notice_audiences"."batch_id" IS NOT NULL)
          AND ("notice_audiences"."scope" <> 'guardian' OR "notice_audiences"."guardian_id" IS NOT NULL)),
	CONSTRAINT "notice_audiences_scope_valid" CHECK ("notice_audiences"."scope" IN ('institute', 'branch', 'program', 'class', 'section', 'batch', 'guardian'))
);
--> statement-breakpoint
CREATE TABLE "notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"visible_from" timestamp (3) with time zone,
	"expires_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"published_by_user_id" uuid,
	"published_at" timestamp (3) with time zone,
	"expired_by_user_id" uuid,
	"expired_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "notices_title_valid" CHECK (btrim("notices"."title") <> '' AND char_length("notices"."title") <= 150),
	CONSTRAINT "notices_body_valid" CHECK (btrim("notices"."body") <> '' AND char_length("notices"."body") <= 5000),
	CONSTRAINT "notices_status_valid" CHECK ("notices"."status" IN ('draft', 'published', 'expired')),
	CONSTRAINT "notices_published_consistent" CHECK (("notices"."status" = 'draft') = ("notices"."published_by_user_id" IS NULL)
          AND ("notices"."published_by_user_id" IS NULL) = ("notices"."published_at" IS NULL)
          AND ("notices"."published_at" IS NULL) = ("notices"."visible_from" IS NULL)),
	CONSTRAINT "notices_expired_consistent" CHECK (("notices"."status" = 'expired') = ("notices"."expired_by_user_id" IS NOT NULL)
          AND ("notices"."expired_by_user_id" IS NULL) = ("notices"."expired_at" IS NULL)),
	CONSTRAINT "notices_expiry_after_start" CHECK ("notices"."expires_at" IS NULL OR "notices"."visible_from" IS NULL OR "notices"."expires_at" > "notices"."visible_from")
);
--> statement-breakpoint
ALTER TABLE "notice_audiences" ADD CONSTRAINT "notice_audiences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_audiences" ADD CONSTRAINT "notice_audiences_notice_fk" FOREIGN KEY ("tenant_id","notice_id") REFERENCES "public"."notices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_audiences" ADD CONSTRAINT "notice_audiences_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_audiences" ADD CONSTRAINT "notice_audiences_program_fk" FOREIGN KEY ("tenant_id","program_id") REFERENCES "public"."programs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_audiences" ADD CONSTRAINT "notice_audiences_class_fk" FOREIGN KEY ("tenant_id","class_id") REFERENCES "public"."school_classes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_audiences" ADD CONSTRAINT "notice_audiences_section_fk" FOREIGN KEY ("tenant_id","section_id") REFERENCES "public"."school_sections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_audiences" ADD CONSTRAINT "notice_audiences_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_audiences" ADD CONSTRAINT "notice_audiences_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_expired_by_user_id_users_id_fk" FOREIGN KEY ("expired_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notice_audiences_notice_idx" ON "notice_audiences" USING btree ("tenant_id","notice_id");--> statement-breakpoint
CREATE INDEX "notices_tenant_status_idx" ON "notices" USING btree ("tenant_id","status");--> statement-breakpoint
-- Phase 21A.1 (ADR-0028). Notices are never deleted. A draft changes freely; publishing needs an audience and
-- freezes title, body, start, end and audiences; the only later change is published -> expired.
-- Down path (not run automatically): drizzle/down/0027_notices.down.sql
CREATE TRIGGER notices_set_updated_at BEFORE UPDATE ON notices FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION notices_never_deleted() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'notices are never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'notices_never_deleted';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER notices_no_delete BEFORE DELETE ON notices FOR EACH ROW EXECUTE FUNCTION notices_never_deleted();
--> statement-breakpoint
CREATE FUNCTION notices_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id THEN
    RAISE EXCEPTION 'a notice cannot move or change author'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'notices_identity_frozen';
  END IF;
  IF OLD.status = 'draft' THEN
    IF NEW.status = 'published' AND NOT EXISTS (
      SELECT 1 FROM notice_audiences a WHERE a.tenant_id = NEW.tenant_id AND a.notice_id = NEW.id) THEN
      RAISE EXCEPTION 'a notice needs an audience before it is published'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'notices_publish_needs_audience';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'published' AND NEW.status = 'expired'
     AND (NEW.title, NEW.body, NEW.visible_from, NEW.expires_at, NEW.published_by_user_id, NEW.published_at)
         IS NOT DISTINCT FROM
         (OLD.title, OLD.body, OLD.visible_from, OLD.expires_at, OLD.published_by_user_id, OLD.published_at) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a published or expired notice cannot change (only published -> expired)'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'notices_published_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER notices_guard BEFORE UPDATE ON notices FOR EACH ROW EXECUTE FUNCTION notices_guard();
--> statement-breakpoint
CREATE FUNCTION notice_audiences_guard() RETURNS trigger AS $$
DECLARE
  target_tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  target_notice uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.notice_id ELSE NEW.notice_id END;
  notice_status text;
BEGIN
  SELECT n.status INTO notice_status FROM notices n
    WHERE n.tenant_id = target_tenant AND n.id = target_notice FOR SHARE;
  IF notice_status IS DISTINCT FROM 'draft'
     OR (TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.notice_id) IS DISTINCT FROM (OLD.tenant_id, OLD.notice_id)) THEN
    RAISE EXCEPTION 'audiences change only while the notice is a draft'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'notice_audiences_frozen';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER notice_audiences_guard BEFORE INSERT OR UPDATE OR DELETE ON notice_audiences FOR EACH ROW EXECUTE FUNCTION notice_audiences_guard();
