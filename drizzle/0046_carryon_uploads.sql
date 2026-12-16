CREATE TABLE "carryon_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"metadata_version" integer NOT NULL,
	"source" text NOT NULL,
	"state" text NOT NULL,
	"privacy" text NOT NULL,
	"session_encrypted" text,
	"file_name" text,
	"size_bytes" bigint,
	"content_type" text,
	"bytes_received" bigint DEFAULT 0 NOT NULL,
	"sessions_opened" integer DEFAULT 0 NOT NULL,
	"youtube_video_id" text,
	"youtube_status" text,
	"error_code" text,
	"last_checked_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"completed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_uploads_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_uploads_enums_valid" CHECK ("carryon_uploads"."source" IN ('direct', 'attached')
        AND "carryon_uploads"."state" IN ('uploading', 'processing', 'ready', 'failed', 'cancelled')
        AND "carryon_uploads"."privacy" IN ('private', 'unlisted')),
	CONSTRAINT "carryon_uploads_session_valid" CHECK (("carryon_uploads"."session_encrypted" IS NULL OR ("carryon_uploads"."state" = 'uploading' AND "carryon_uploads"."session_encrypted" ~ '^v1[.][0-9a-f]{8}[.]'))
        AND ("carryon_uploads"."source" = 'direct' OR ("carryon_uploads"."session_encrypted" IS NULL AND "carryon_uploads"."state" <> 'uploading'))),
	CONSTRAINT "carryon_uploads_file_valid" CHECK (("carryon_uploads"."source" = 'attached') OR (
          "carryon_uploads"."size_bytes" BETWEEN 1 AND 274877906944
          AND "carryon_uploads"."content_type" ~ '^video/[a-z0-9.+-]{1,60}$'
          AND char_length("carryon_uploads"."file_name") BETWEEN 1 AND 200
          AND "carryon_uploads"."bytes_received" BETWEEN 0 AND "carryon_uploads"."size_bytes")),
	CONSTRAINT "carryon_uploads_video_valid" CHECK (("carryon_uploads"."youtube_video_id" IS NULL OR "carryon_uploads"."youtube_video_id" ~ '^[A-Za-z0-9_-]{11}$')
        AND ("carryon_uploads"."state" NOT IN ('processing', 'ready') OR "carryon_uploads"."youtube_video_id" IS NOT NULL)
        AND ("carryon_uploads"."error_code" IS NULL OR "carryon_uploads"."error_code" ~ '^[a-z0-9_]{1,60}$')
        AND ("carryon_uploads"."youtube_status" IS NULL OR "carryon_uploads"."youtube_status" ~ '^[a-zA-Z_]{1,40}$'))
);
--> statement-breakpoint
ALTER TABLE "carryon_uploads" ADD CONSTRAINT "carryon_uploads_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_uploads" ADD CONSTRAINT "carryon_uploads_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_uploads" ADD CONSTRAINT "carryon_uploads_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_uploads_one_active_idx" ON "carryon_uploads" USING btree ("tenant_id","project_id") WHERE "carryon_uploads"."state" NOT IN ('failed', 'cancelled');--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_uploads_video_idx" ON "carryon_uploads" USING btree ("tenant_id","youtube_video_id") WHERE "carryon_uploads"."youtube_video_id" IS NOT NULL AND "carryon_uploads"."state" NOT IN ('failed', 'cancelled');--> statement-breakpoint
CREATE INDEX "carryon_uploads_processing_idx" ON "carryon_uploads" USING btree ("state","last_checked_at") WHERE "carryon_uploads"."state" = 'processing';--> statement-breakpoint
CREATE TRIGGER carryon_uploads_set_updated_at BEFORE UPDATE ON carryon_uploads FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION carryon_uploads_guard() RETURNS trigger AS $$
BEGIN
  -- Uploads are history (Phase 32, ADR-0039): never deleted; a failed or cancelled upload never changes again; a row
  -- keeps its institute, project, metadata version, source and creator; a video id, once known, never changes; bytes
  -- received only go up.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'uploads are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.state IN ('failed', 'cancelled') THEN
    RAISE EXCEPTION 'a failed or cancelled upload cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.project_id, NEW.metadata_version, NEW.source, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.project_id, OLD.metadata_version, OLD.source, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'an upload keeps its institute, project, version, source and creator' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.youtube_video_id IS NOT NULL AND NEW.youtube_video_id IS DISTINCT FROM OLD.youtube_video_id THEN
    RAISE EXCEPTION 'an upload keeps its YouTube video' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.bytes_received < OLD.bytes_received AND NEW.state = 'uploading' AND NEW.sessions_opened = OLD.sessions_opened THEN
    RAISE EXCEPTION 'bytes received only go up within a session' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_uploads_guard BEFORE UPDATE OR DELETE ON carryon_uploads FOR EACH ROW EXECUTE FUNCTION carryon_uploads_guard();
