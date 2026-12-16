CREATE TABLE "carryon_recordings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"state" text DEFAULT 'uploading' NOT NULL,
	"storage_key" text NOT NULL,
	"file_name" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"content_type" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_recordings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_recordings_storage_key_key" UNIQUE("storage_key"),
	CONSTRAINT "carryon_recordings_values_valid" CHECK ("carryon_recordings"."state" IN ('uploading', 'ready', 'failed')
        AND "carryon_recordings"."storage_key" LIKE 'tenants/' || "carryon_recordings"."tenant_id"::text || '/%' AND "carryon_recordings"."storage_key" !~ '\.\.'
        AND char_length("carryon_recordings"."file_name") BETWEEN 1 AND 200
        AND "carryon_recordings"."size_bytes" BETWEEN 1 AND 4294967296
        AND "carryon_recordings"."content_type" ~ '^video/[a-z0-9.+-]{1,60}$')
);
--> statement-breakpoint
CREATE TABLE "carryon_render_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"candidate_id" uuid NOT NULL,
	"recording_id" uuid NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_hash" text,
	"lease_expires_at" timestamp (3) with time zone,
	"captions" text NOT NULL,
	"brand_text" text,
	"output_key" text NOT NULL,
	"output_bytes" bigint,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"burned_in" boolean,
	"error_code" text,
	"review" text,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp (3) with time zone,
	"upload_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_render_jobs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_render_jobs_output_key_key" UNIQUE("output_key"),
	CONSTRAINT "carryon_render_jobs_values_valid" CHECK ("carryon_render_jobs"."state" IN ('queued', 'claimed', 'succeeded', 'failed', 'cancelled')
        AND "carryon_render_jobs"."attempts" BETWEEN 0 AND 10
        AND "carryon_render_jobs"."output_key" LIKE 'tenants/' || "carryon_render_jobs"."tenant_id"::text || '/%' AND "carryon_render_jobs"."output_key" !~ '\.\.'
        AND char_length("carryon_render_jobs"."captions") <= 200000
        AND ("carryon_render_jobs"."brand_text" IS NULL OR char_length("carryon_render_jobs"."brand_text") BETWEEN 1 AND 80)
        AND ("carryon_render_jobs"."error_code" IS NULL OR "carryon_render_jobs"."error_code" ~ '^[a-z0-9_]{1,60}$')
        AND ("carryon_render_jobs"."state" = 'claimed') = ("carryon_render_jobs"."lease_hash" IS NOT NULL AND "carryon_render_jobs"."lease_expires_at" IS NOT NULL)
        AND ("carryon_render_jobs"."state" <> 'succeeded' OR ("carryon_render_jobs"."output_bytes" > 0 AND "carryon_render_jobs"."width" > 0 AND "carryon_render_jobs"."height" > 0 AND "carryon_render_jobs"."duration_ms" > 0 AND "carryon_render_jobs"."burned_in" IS NOT NULL))
        AND ("carryon_render_jobs"."review" IS NULL OR ("carryon_render_jobs"."state" = 'succeeded' AND "carryon_render_jobs"."reviewed_at" IS NOT NULL AND "carryon_render_jobs"."reviewed_by_user_id" IS NOT NULL))
        AND ("carryon_render_jobs"."upload_id" IS NULL OR "carryon_render_jobs"."review" = 'approved'))
);
--> statement-breakpoint
CREATE TABLE "carryon_short_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"transcript_id" uuid NOT NULL,
	"start_ms" integer NOT NULL,
	"end_ms" integer NOT NULL,
	"title" text NOT NULL,
	"reason" text,
	"sources" jsonb NOT NULL,
	"state" text DEFAULT 'suggested' NOT NULL,
	"short_project_id" uuid,
	"usage_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"decided_by_user_id" uuid,
	"decided_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_short_candidates_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_short_candidates_values_valid" CHECK ("carryon_short_candidates"."state" IN ('suggested', 'selected', 'dismissed')
        AND "carryon_short_candidates"."start_ms" >= 0
        AND "carryon_short_candidates"."end_ms" - "carryon_short_candidates"."start_ms" BETWEEN 5000 AND 180000
        AND char_length("carryon_short_candidates"."title") BETWEEN 1 AND 100
        AND ("carryon_short_candidates"."reason" IS NULL OR char_length("carryon_short_candidates"."reason") BETWEEN 1 AND 300)
        AND jsonb_typeof("carryon_short_candidates"."sources") = 'array'
        AND ("carryon_short_candidates"."state" = 'suggested') = ("carryon_short_candidates"."decided_at" IS NULL)
        AND ("carryon_short_candidates"."short_project_id" IS NULL OR "carryon_short_candidates"."state" = 'selected'))
);
--> statement-breakpoint
ALTER TABLE "carryon_uploads" DROP CONSTRAINT "carryon_uploads_enums_valid";--> statement-breakpoint
ALTER TABLE "carryon_uploads" DROP CONSTRAINT "carryon_uploads_session_valid";--> statement-breakpoint
ALTER TABLE "carryon_recordings" ADD CONSTRAINT "carryon_recordings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_recordings" ADD CONSTRAINT "carryon_recordings_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_recordings" ADD CONSTRAINT "carryon_recordings_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_render_jobs" ADD CONSTRAINT "carryon_render_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_render_jobs" ADD CONSTRAINT "carryon_render_jobs_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_render_jobs" ADD CONSTRAINT "carryon_render_jobs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_render_jobs" ADD CONSTRAINT "carryon_render_jobs_candidate_fk" FOREIGN KEY ("tenant_id","candidate_id") REFERENCES "public"."carryon_short_candidates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_render_jobs" ADD CONSTRAINT "carryon_render_jobs_recording_fk" FOREIGN KEY ("tenant_id","recording_id") REFERENCES "public"."carryon_recordings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_render_jobs" ADD CONSTRAINT "carryon_render_jobs_upload_fk" FOREIGN KEY ("tenant_id","upload_id") REFERENCES "public"."carryon_uploads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_short_candidates" ADD CONSTRAINT "carryon_short_candidates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_short_candidates" ADD CONSTRAINT "carryon_short_candidates_usage_id_ai_usage_logs_id_fk" FOREIGN KEY ("usage_id") REFERENCES "public"."ai_usage_logs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_short_candidates" ADD CONSTRAINT "carryon_short_candidates_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_short_candidates" ADD CONSTRAINT "carryon_short_candidates_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_short_candidates" ADD CONSTRAINT "carryon_short_candidates_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_short_candidates" ADD CONSTRAINT "carryon_short_candidates_short_project_fk" FOREIGN KEY ("tenant_id","short_project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_short_candidates" ADD CONSTRAINT "carryon_short_candidates_transcript_fk" FOREIGN KEY ("tenant_id","transcript_id") REFERENCES "public"."carryon_transcripts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_recordings_one_active_idx" ON "carryon_recordings" USING btree ("tenant_id","project_id") WHERE "carryon_recordings"."state" IN ('uploading', 'ready');--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_render_jobs_one_live_idx" ON "carryon_render_jobs" USING btree ("tenant_id","candidate_id") WHERE "carryon_render_jobs"."state" IN ('queued', 'claimed') OR ("carryon_render_jobs"."state" = 'succeeded' AND "carryon_render_jobs"."review" IS DISTINCT FROM 'rejected');--> statement-breakpoint
CREATE INDEX "carryon_render_jobs_queue_idx" ON "carryon_render_jobs" USING btree ("created_at") WHERE "carryon_render_jobs"."state" IN ('queued', 'claimed');--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_short_candidates_short_project_idx" ON "carryon_short_candidates" USING btree ("short_project_id") WHERE "carryon_short_candidates"."short_project_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "carryon_short_candidates_project_idx" ON "carryon_short_candidates" USING btree ("tenant_id","project_id");--> statement-breakpoint
ALTER TABLE "carryon_uploads" ADD CONSTRAINT "carryon_uploads_enums_valid" CHECK ("carryon_uploads"."source" IN ('direct', 'attached', 'rendered')
        AND "carryon_uploads"."state" IN ('uploading', 'processing', 'ready', 'failed', 'cancelled')
        AND "carryon_uploads"."privacy" IN ('private', 'unlisted'));--> statement-breakpoint
ALTER TABLE "carryon_uploads" ADD CONSTRAINT "carryon_uploads_session_valid" CHECK (("carryon_uploads"."session_encrypted" IS NULL OR ("carryon_uploads"."state" = 'uploading' AND "carryon_uploads"."session_encrypted" ~ '^v1[.][0-9a-f]{8}[.]'))
        AND ("carryon_uploads"."source" IN ('direct', 'rendered') OR ("carryon_uploads"."session_encrypted" IS NULL AND "carryon_uploads"."state" <> 'uploading')));--> statement-breakpoint
CREATE TRIGGER carryon_short_candidates_set_updated_at BEFORE UPDATE ON carryon_short_candidates FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER carryon_recordings_set_updated_at BEFORE UPDATE ON carryon_recordings FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER carryon_render_jobs_set_updated_at BEFORE UPDATE ON carryon_render_jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION carryon_shorts_guard() RETURNS trigger AS $$
BEGIN
  -- Phase 37, ADR-0044: candidates, recordings and render jobs are history and never deleted.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a row keeps its institute' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'carryon_short_candidates' THEN
    IF (NEW.project_id, NEW.transcript_id, NEW.start_ms, NEW.end_ms, NEW.title, NEW.sources, NEW.usage_id)
       IS DISTINCT FROM (OLD.project_id, OLD.transcript_id, OLD.start_ms, OLD.end_ms, OLD.title, OLD.sources, OLD.usage_id) THEN
      RAISE EXCEPTION 'a Shorts candidate keeps its segment' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.state <> 'suggested' AND NEW.state IS DISTINCT FROM OLD.state THEN
      RAISE EXCEPTION 'a Shorts candidate is decided once' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.short_project_id IS NOT NULL AND NEW.short_project_id IS DISTINCT FROM OLD.short_project_id THEN
      RAISE EXCEPTION 'a Shorts candidate keeps its Short project' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'carryon_recordings' THEN
    IF (NEW.project_id, NEW.storage_key, NEW.size_bytes) IS DISTINCT FROM (OLD.project_id, OLD.storage_key, OLD.size_bytes)
       OR (OLD.state <> 'uploading' AND NEW.state IS DISTINCT FROM OLD.state) THEN
      RAISE EXCEPTION 'a recording keeps its file; ready or failed is final' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF (NEW.candidate_id, NEW.recording_id, NEW.output_key, NEW.captions, NEW.brand_text)
       IS DISTINCT FROM (OLD.candidate_id, OLD.recording_id, OLD.output_key, OLD.captions, OLD.brand_text) THEN
      RAISE EXCEPTION 'a render job keeps its inputs and output' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.state IN ('failed', 'cancelled') THEN
      RAISE EXCEPTION 'a failed or cancelled render job cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.state = 'succeeded' AND (NEW.state <> 'succeeded'
       OR (NEW.output_bytes, NEW.width, NEW.height, NEW.duration_ms, NEW.burned_in)
          IS DISTINCT FROM (OLD.output_bytes, OLD.width, OLD.height, OLD.duration_ms, OLD.burned_in)
       OR (OLD.review IS NOT NULL AND (NEW.review, NEW.reviewed_at) IS DISTINCT FROM (OLD.review, OLD.reviewed_at))
       OR (OLD.upload_id IS NOT NULL AND NEW.upload_id IS DISTINCT FROM OLD.upload_id)) THEN
      RAISE EXCEPTION 'a finished render is reviewed once and uploaded once' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_short_candidates_guard BEFORE UPDATE OR DELETE ON carryon_short_candidates FOR EACH ROW EXECUTE FUNCTION carryon_shorts_guard();--> statement-breakpoint
CREATE TRIGGER carryon_recordings_guard BEFORE UPDATE OR DELETE ON carryon_recordings FOR EACH ROW EXECUTE FUNCTION carryon_shorts_guard();--> statement-breakpoint
CREATE TRIGGER carryon_render_jobs_guard BEFORE UPDATE OR DELETE ON carryon_render_jobs FOR EACH ROW EXECUTE FUNCTION carryon_shorts_guard();
