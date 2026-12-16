CREATE TABLE "carryon_thumbnails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"provider" text DEFAULT 'manual' NOT NULL,
	"brief" text,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"checklist" text[] DEFAULT '{}'::text[] NOT NULL,
	"approved_by_user_id" uuid,
	"approved_at" timestamp (3) with time zone,
	"youtube_status" text DEFAULT 'not_sent' NOT NULL,
	"youtube_target_id" text,
	"youtube_error_code" text,
	"sent_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_thumbnails_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_thumbnails_version_key" UNIQUE("tenant_id","project_id","version"),
	CONSTRAINT "carryon_thumbnails_storage_key_key" UNIQUE("storage_key"),
	CONSTRAINT "carryon_thumbnails_key_in_tenant" CHECK ("carryon_thumbnails"."storage_key" LIKE 'tenants/' || "carryon_thumbnails"."tenant_id"::text || '/thumbnail/%' AND "carryon_thumbnails"."storage_key" !~ '\.\.'),
	CONSTRAINT "carryon_thumbnails_file_valid" CHECK ("carryon_thumbnails"."version" >= 1
        AND "carryon_thumbnails"."content_type" IN ('image/png', 'image/jpeg')
        AND "carryon_thumbnails"."size_bytes" BETWEEN 1 AND 5242880
        AND "carryon_thumbnails"."sha256" ~ '^[0-9a-f]{64}$'
        AND "carryon_thumbnails"."width" BETWEEN 1 AND 8000 AND "carryon_thumbnails"."height" BETWEEN 1 AND 8000
        AND "carryon_thumbnails"."provider" ~ '^[a-z][a-z0-9_-]{0,29}$'
        AND ("carryon_thumbnails"."brief" IS NULL OR char_length("carryon_thumbnails"."brief") BETWEEN 1 AND 2000)),
	CONSTRAINT "carryon_thumbnails_state_valid" CHECK ("carryon_thumbnails"."state" IN ('draft', 'approved', 'replaced', 'rejected')
        AND ("carryon_thumbnails"."state" IN ('approved', 'replaced')) = ("carryon_thumbnails"."approved_at" IS NOT NULL AND "carryon_thumbnails"."approved_by_user_id" IS NOT NULL)
        AND ("carryon_thumbnails"."state" NOT IN ('approved', 'replaced') OR cardinality("carryon_thumbnails"."checklist") = 8)),
	CONSTRAINT "carryon_thumbnails_sent_valid" CHECK ("carryon_thumbnails"."youtube_status" IN ('not_sent', 'sent', 'failed')
        AND ("carryon_thumbnails"."youtube_status" = 'not_sent' OR "carryon_thumbnails"."state" IN ('approved', 'replaced'))
        AND ("carryon_thumbnails"."youtube_status" <> 'sent' OR ("carryon_thumbnails"."sent_at" IS NOT NULL AND "carryon_thumbnails"."youtube_target_id" IS NOT NULL))
        AND ("carryon_thumbnails"."youtube_target_id" IS NULL OR "carryon_thumbnails"."youtube_target_id" ~ '^[A-Za-z0-9_-]{11}$')
        AND ("carryon_thumbnails"."youtube_error_code" IS NULL OR "carryon_thumbnails"."youtube_error_code" ~ '^[a-z0-9_]{1,60}$'))
);
--> statement-breakpoint
ALTER TABLE "carryon_thumbnails" ADD CONSTRAINT "carryon_thumbnails_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_thumbnails" ADD CONSTRAINT "carryon_thumbnails_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_thumbnails" ADD CONSTRAINT "carryon_thumbnails_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_thumbnails" ADD CONSTRAINT "carryon_thumbnails_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_thumbnails_one_approved_idx" ON "carryon_thumbnails" USING btree ("tenant_id","project_id") WHERE "carryon_thumbnails"."state" = 'approved';--> statement-breakpoint
CREATE TRIGGER carryon_thumbnails_set_updated_at BEFORE UPDATE ON carryon_thumbnails FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION carryon_thumbnails_guard() RETURNS trigger AS $$
BEGIN
  -- Thumbnail versions are history (Phase 33, ADR-0040): never deleted; the image and what it is never change; a
  -- rejected or replaced version is never approved again.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'thumbnail versions are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.project_id, NEW.version, NEW.provider, NEW.brief, NEW.storage_key, NEW.content_type, NEW.size_bytes, NEW.sha256, NEW.width, NEW.height, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.project_id, OLD.version, OLD.provider, OLD.brief, OLD.storage_key, OLD.content_type, OLD.size_bytes, OLD.sha256, OLD.width, OLD.height, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a thumbnail version keeps its image' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.state IN ('rejected', 'replaced') AND NEW.state = 'approved' THEN
    RAISE EXCEPTION 'a rejected or replaced thumbnail cannot be approved again' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_thumbnails_guard BEFORE UPDATE OR DELETE ON carryon_thumbnails FOR EACH ROW EXECUTE FUNCTION carryon_thumbnails_guard();
