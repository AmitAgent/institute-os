CREATE TABLE "carryon_promo_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"frequency" text NOT NULL,
	"weekday" integer NOT NULL,
	"time" text NOT NULL,
	"language" text NOT NULL,
	"acting_user_id" uuid NOT NULL,
	"active_from" timestamp (3) with time zone NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_promo_settings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_promo_settings_tenant_key" UNIQUE("tenant_id"),
	CONSTRAINT "carryon_promo_settings_values_valid" CHECK ("carryon_promo_settings"."frequency" IN ('daily', 'weekly') AND "carryon_promo_settings"."weekday" BETWEEN 1 AND 7
        AND "carryon_promo_settings"."time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        AND "carryon_promo_settings"."language" IN ('hi', 'en', 'hinglish'))
);
--> statement-breakpoint
CREATE TABLE "carryon_promo_shorts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"slot_date" date,
	"language" text NOT NULL,
	"state" text DEFAULT 'writing' NOT NULL,
	"current_version" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"error_code" text,
	"approved_version" integer,
	"approved_by_user_id" uuid,
	"approved_at" timestamp (3) with time zone,
	"project_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_promo_shorts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_promo_shorts_values_valid" CHECK ("carryon_promo_shorts"."state" IN ('writing', 'draft', 'approved', 'discarded', 'failed')
        AND "carryon_promo_shorts"."language" IN ('hi', 'en', 'hinglish')
        AND "carryon_promo_shorts"."current_version" >= 0 AND "carryon_promo_shorts"."attempts" BETWEEN 0 AND 10
        AND ("carryon_promo_shorts"."error_code" IS NULL OR "carryon_promo_shorts"."error_code" ~ '^[a-z0-9_]{1,60}$')
        AND ("carryon_promo_shorts"."state" NOT IN ('draft', 'approved') OR "carryon_promo_shorts"."current_version" >= 1)),
	CONSTRAINT "carryon_promo_shorts_approval_valid" CHECK (("carryon_promo_shorts"."state" = 'approved') = ("carryon_promo_shorts"."approved_version" IS NOT NULL AND "carryon_promo_shorts"."approved_by_user_id" IS NOT NULL
          AND "carryon_promo_shorts"."approved_at" IS NOT NULL)
        AND ("carryon_promo_shorts"."state" <> 'approved' OR ("carryon_promo_shorts"."approved_version" = "carryon_promo_shorts"."current_version" AND "carryon_promo_shorts"."project_id" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "carryon_promo_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"short_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"written_by" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"hashtags" text[] DEFAULT '{}'::text[] NOT NULL,
	"scenes" jsonb NOT NULL,
	"sources" jsonb NOT NULL,
	"usage_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"render_state" text DEFAULT 'queued' NOT NULL,
	"render_attempts" integer DEFAULT 0 NOT NULL,
	"lease_hash" text,
	"lease_expires_at" timestamp (3) with time zone,
	"output_key" text NOT NULL,
	"output_bytes" bigint,
	"duration_ms" integer,
	"burned_in" boolean,
	"render_error" text,
	"rendered_at" timestamp (3) with time zone,
	"output_deleted_at" timestamp (3) with time zone,
	CONSTRAINT "carryon_promo_versions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_promo_versions_version_key" UNIQUE("tenant_id","short_id","version"),
	CONSTRAINT "carryon_promo_versions_output_key_key" UNIQUE("output_key"),
	CONSTRAINT "carryon_promo_versions_text_valid" CHECK ("carryon_promo_versions"."version" >= 1 AND "carryon_promo_versions"."written_by" IN ('ai', 'edit')
        AND ("carryon_promo_versions"."written_by" = 'ai') = ("carryon_promo_versions"."usage_id" IS NOT NULL)
        AND char_length(btrim("carryon_promo_versions"."title")) BETWEEN 1 AND 100 AND "carryon_promo_versions"."title" !~ '[<>]'
        AND char_length("carryon_promo_versions"."description") BETWEEN 1 AND 5000 AND "carryon_promo_versions"."description" !~ '[<>]'
        AND cardinality("carryon_promo_versions"."hashtags") <= 15
        AND jsonb_typeof("carryon_promo_versions"."scenes") = 'array' AND jsonb_array_length("carryon_promo_versions"."scenes") BETWEEN 2 AND 8
        AND jsonb_typeof("carryon_promo_versions"."sources") = 'object'),
	CONSTRAINT "carryon_promo_versions_render_valid" CHECK ("carryon_promo_versions"."render_state" IN ('queued', 'claimed', 'succeeded', 'failed', 'cancelled')
        AND "carryon_promo_versions"."render_attempts" BETWEEN 0 AND 10
        AND ("carryon_promo_versions"."render_state" = 'claimed') = ("carryon_promo_versions"."lease_hash" IS NOT NULL AND "carryon_promo_versions"."lease_expires_at" IS NOT NULL)
        AND "carryon_promo_versions"."output_key" LIKE 'tenants/' || "carryon_promo_versions"."tenant_id"::text || '/%' AND "carryon_promo_versions"."output_key" !~ '\.\.'
        AND ("carryon_promo_versions"."render_error" IS NULL OR "carryon_promo_versions"."render_error" ~ '^[a-z0-9_]{1,60}$')
        AND ("carryon_promo_versions"."render_state" <> 'succeeded' OR ("carryon_promo_versions"."output_bytes" > 0 AND "carryon_promo_versions"."duration_ms" BETWEEN 13500 AND 31500
          AND "carryon_promo_versions"."burned_in" AND "carryon_promo_versions"."rendered_at" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "promo_fee_highlights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"text" text NOT NULL,
	"is_public" boolean DEFAULT false NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp (3) with time zone,
	CONSTRAINT "promo_fee_highlights_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "promo_fee_highlights_text_valid" CHECK (char_length(btrim("promo_fee_highlights"."text")) BETWEEN 3 AND 120)
);
--> statement-breakpoint
CREATE TABLE "promo_openings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"batch_id" uuid,
	"opens_on" date,
	"closes_on" date NOT NULL,
	"starts_on" date,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp (3) with time zone,
	CONSTRAINT "promo_openings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "promo_openings_dates_valid" CHECK ("promo_openings"."opens_on" IS NULL OR "promo_openings"."opens_on" <= "promo_openings"."closes_on")
);
--> statement-breakpoint
CREATE TABLE "promo_photo_students" (
	"tenant_id" uuid NOT NULL,
	"photo_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	CONSTRAINT "promo_photo_students_pkey" PRIMARY KEY("tenant_id","photo_id","student_id")
);
--> statement-breakpoint
CREATE TABLE "promo_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"description" text NOT NULL,
	"shows_children" boolean NOT NULL,
	"storage_key" text NOT NULL,
	"sha256" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp (3) with time zone,
	CONSTRAINT "promo_photos_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "promo_photos_storage_key_key" UNIQUE("storage_key"),
	CONSTRAINT "promo_photos_values_valid" CHECK ("promo_photos"."subject" IN ('campus', 'classroom', 'event', 'students')
        AND char_length(btrim("promo_photos"."description")) BETWEEN 1 AND 120
        AND "promo_photos"."storage_key" LIKE 'tenants/' || "promo_photos"."tenant_id"::text || '/%' AND "promo_photos"."storage_key" !~ '\.\.'
        AND "promo_photos"."sha256" ~ '^[0-9a-f]{64}$' AND "promo_photos"."size_bytes" BETWEEN 1 AND 5242880
        AND "promo_photos"."width" BETWEEN 1 AND 6000 AND "promo_photos"."height" BETWEEN 1 AND 6000)
);
--> statement-breakpoint
CREATE TABLE "promo_toppers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"achievement" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp (3) with time zone,
	CONSTRAINT "promo_toppers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "promo_toppers_text_valid" CHECK (char_length(btrim("promo_toppers"."achievement")) BETWEEN 3 AND 80)
);
--> statement-breakpoint
ALTER TABLE "carryon_uploads" DROP CONSTRAINT "carryon_uploads_enums_valid";--> statement-breakpoint
ALTER TABLE "student_guardians" ADD COLUMN "may_appear_in_promos" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "carryon_promo_settings" ADD CONSTRAINT "carryon_promo_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_settings" ADD CONSTRAINT "carryon_promo_settings_acting_user_id_users_id_fk" FOREIGN KEY ("acting_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_settings" ADD CONSTRAINT "carryon_promo_settings_workspace_fk" FOREIGN KEY ("tenant_id","workspace_id") REFERENCES "public"."carryon_workspaces"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_shorts" ADD CONSTRAINT "carryon_promo_shorts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_shorts" ADD CONSTRAINT "carryon_promo_shorts_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_shorts" ADD CONSTRAINT "carryon_promo_shorts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_shorts" ADD CONSTRAINT "carryon_promo_shorts_workspace_fk" FOREIGN KEY ("tenant_id","workspace_id") REFERENCES "public"."carryon_workspaces"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_shorts" ADD CONSTRAINT "carryon_promo_shorts_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_versions" ADD CONSTRAINT "carryon_promo_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_versions" ADD CONSTRAINT "carryon_promo_versions_usage_id_ai_usage_logs_id_fk" FOREIGN KEY ("usage_id") REFERENCES "public"."ai_usage_logs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_versions" ADD CONSTRAINT "carryon_promo_versions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_promo_versions" ADD CONSTRAINT "carryon_promo_versions_short_fk" FOREIGN KEY ("tenant_id","short_id") REFERENCES "public"."carryon_promo_shorts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_fee_highlights" ADD CONSTRAINT "promo_fee_highlights_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_fee_highlights" ADD CONSTRAINT "promo_fee_highlights_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_openings" ADD CONSTRAINT "promo_openings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_openings" ADD CONSTRAINT "promo_openings_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_openings" ADD CONSTRAINT "promo_openings_program_fk" FOREIGN KEY ("tenant_id","program_id") REFERENCES "public"."programs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_openings" ADD CONSTRAINT "promo_openings_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_openings" ADD CONSTRAINT "promo_openings_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_photo_students" ADD CONSTRAINT "promo_photo_students_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_photo_students" ADD CONSTRAINT "promo_photo_students_photo_fk" FOREIGN KEY ("tenant_id","photo_id") REFERENCES "public"."promo_photos"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_photo_students" ADD CONSTRAINT "promo_photo_students_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_photos" ADD CONSTRAINT "promo_photos_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_photos" ADD CONSTRAINT "promo_photos_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_toppers" ADD CONSTRAINT "promo_toppers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_toppers" ADD CONSTRAINT "promo_toppers_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_toppers" ADD CONSTRAINT "promo_toppers_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_promo_shorts_one_per_slot_idx" ON "carryon_promo_shorts" USING btree ("tenant_id","slot_date") WHERE "carryon_promo_shorts"."slot_date" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "carryon_promo_shorts_writing_idx" ON "carryon_promo_shorts" USING btree ("next_attempt_at") WHERE "carryon_promo_shorts"."state" = 'writing';--> statement-breakpoint
CREATE INDEX "carryon_promo_shorts_list_idx" ON "carryon_promo_shorts" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "carryon_promo_versions_queue_idx" ON "carryon_promo_versions" USING btree ("created_at") WHERE "carryon_promo_versions"."render_state" IN ('queued', 'claimed');--> statement-breakpoint
CREATE INDEX "promo_openings_list_idx" ON "promo_openings" USING btree ("tenant_id","closes_on");--> statement-breakpoint
CREATE INDEX "promo_photos_list_idx" ON "promo_photos" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "carryon_uploads" ADD CONSTRAINT "carryon_uploads_enums_valid" CHECK ("carryon_uploads"."source" IN ('direct', 'attached', 'rendered')
        AND "carryon_uploads"."state" IN ('uploading', 'processing', 'ready', 'failed', 'cancelled')
        AND ("carryon_uploads"."privacy" IN ('private', 'unlisted') OR ("carryon_uploads"."privacy" = 'public' AND "carryon_uploads"."source" = 'rendered')));
--> statement-breakpoint
ALTER TABLE carryon_promo_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON carryon_promo_settings USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE carryon_promo_shorts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON carryon_promo_shorts USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE carryon_promo_versions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON carryon_promo_versions USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE promo_photos ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON promo_photos USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE promo_photo_students ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON promo_photo_students USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE promo_openings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON promo_openings USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE promo_fee_highlights ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON promo_fee_highlights USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE promo_toppers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON promo_toppers USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
CREATE TRIGGER carryon_promo_settings_set_updated_at BEFORE UPDATE ON carryon_promo_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER carryon_promo_shorts_set_updated_at BEFORE UPDATE ON carryon_promo_shorts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION carryon_promo_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Phase 92, ADR-0101: Shorts and their versions are history. A version keeps its words, sources and finished video;
  -- a discarded Short stays discarded; a Short keeps its institute and date.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'carryon_promo_shorts' THEN
    IF (NEW.tenant_id, NEW.workspace_id, NEW.slot_date, NEW.created_by_user_id, NEW.created_at)
       IS DISTINCT FROM (OLD.tenant_id, OLD.workspace_id, OLD.slot_date, OLD.created_by_user_id, OLD.created_at)
       OR NEW.current_version < OLD.current_version
       OR (OLD.state = 'discarded' AND NEW.state <> 'discarded') THEN
      RAISE EXCEPTION 'a promo Short keeps its institute and date, and a discarded one stays discarded' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF (NEW.tenant_id, NEW.short_id, NEW.version, NEW.written_by, NEW.title, NEW.description, NEW.hashtags, NEW.scenes,
        NEW.sources, NEW.usage_id, NEW.created_by_user_id, NEW.created_at, NEW.output_key)
       IS DISTINCT FROM (OLD.tenant_id, OLD.short_id, OLD.version, OLD.written_by, OLD.title, OLD.description, OLD.hashtags,
        OLD.scenes, OLD.sources, OLD.usage_id, OLD.created_by_user_id, OLD.created_at, OLD.output_key) THEN
      RAISE EXCEPTION 'a promo version keeps its words and sources' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.render_state = 'succeeded' AND (NEW.render_state, NEW.output_bytes, NEW.duration_ms)
       IS DISTINCT FROM (OLD.render_state, OLD.output_bytes, OLD.duration_ms) THEN
      RAISE EXCEPTION 'a finished video does not change' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER carryon_promo_shorts_guard BEFORE UPDATE OR DELETE ON carryon_promo_shorts FOR EACH ROW EXECUTE FUNCTION carryon_promo_guard();
--> statement-breakpoint
CREATE TRIGGER carryon_promo_versions_guard BEFORE UPDATE OR DELETE ON carryon_promo_versions FOR EACH ROW EXECUTE FUNCTION carryon_promo_guard();
--> statement-breakpoint
CREATE FUNCTION promo_sources_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Phase 92, ADR-0101: a source is added and later removed, never reworded, so a video cannot change its meaning.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are removed, never deleted', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.removed_at IS NOT NULL
     OR to_jsonb(NEW) - 'removed_at' - 'is_public' IS DISTINCT FROM to_jsonb(OLD) - 'removed_at' - 'is_public' THEN
    RAISE EXCEPTION 'a promo source does not change; remove it and add another' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER promo_photos_guard BEFORE UPDATE OR DELETE ON promo_photos FOR EACH ROW EXECUTE FUNCTION promo_sources_guard();
--> statement-breakpoint
CREATE TRIGGER promo_openings_guard BEFORE UPDATE OR DELETE ON promo_openings FOR EACH ROW EXECUTE FUNCTION promo_sources_guard();
--> statement-breakpoint
CREATE TRIGGER promo_fee_highlights_guard BEFORE UPDATE OR DELETE ON promo_fee_highlights FOR EACH ROW EXECUTE FUNCTION promo_sources_guard();
--> statement-breakpoint
CREATE TRIGGER promo_toppers_guard BEFORE UPDATE OR DELETE ON promo_toppers FOR EACH ROW EXECUTE FUNCTION promo_sources_guard();
--> statement-breakpoint
CREATE FUNCTION promo_photo_students_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the children named in a photo do not change' USING ERRCODE = 'check_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER promo_photo_students_guard BEFORE UPDATE OR DELETE ON promo_photo_students FOR EACH ROW EXECUTE FUNCTION promo_photo_students_guard();
--> statement-breakpoint
-- The retired parts of CarryON (ADR-0101): first close what was still running, then make the tables read-only.
UPDATE carryon_autopilot_settings SET enabled = false WHERE enabled;
--> statement-breakpoint
UPDATE carryon_autopilot_runs SET state = 'cancelled', error_code = 'feature_retired' WHERE state IN ('running', 'ready_for_approval', 'failed');
--> statement-breakpoint
UPDATE carryon_chat_sessions SET state = 'stopped', ended_at = now() WHERE state = 'running';
--> statement-breakpoint
UPDATE carryon_live_broadcasts SET state = 'failed', error_code = 'feature_retired' WHERE state = 'creating';
--> statement-breakpoint
UPDATE carryon_transcripts SET state = 'failed', error_code = 'feature_retired' WHERE state = 'waiting';
--> statement-breakpoint
UPDATE carryon_recordings SET state = 'failed' WHERE state = 'uploading';
--> statement-breakpoint
UPDATE carryon_render_jobs SET state = 'cancelled', lease_hash = NULL, lease_expires_at = NULL, error_code = 'feature_retired' WHERE state IN ('queued', 'claimed');
--> statement-breakpoint
UPDATE carryon_uploads SET state = 'cancelled', session_encrypted = NULL, error_code = 'feature_retired' WHERE state = 'uploading';
--> statement-breakpoint
CREATE FUNCTION carryon_retired() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is read-only: this part of CarryON was retired (ADR-0101)', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER carryon_channel_settings_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_channel_settings FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_live_broadcasts_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_live_broadcasts FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_chat_sessions_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_chat_sessions FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_transcripts_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_transcripts FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_learning_drafts_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_learning_drafts FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_short_candidates_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_short_candidates FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_recordings_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_recordings FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_render_jobs_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_render_jobs FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_thumbnails_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_thumbnails FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_autopilot_settings_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_autopilot_settings FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_autopilot_runs_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_autopilot_runs FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_autopilot_stages_retired BEFORE INSERT OR UPDATE OR DELETE ON carryon_autopilot_stages FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
-- Chat messages and their drafts may still be deleted: the 7-day retention of ADR-0042 goes on.
CREATE TRIGGER carryon_chat_messages_retired BEFORE INSERT OR UPDATE ON carryon_chat_messages FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
CREATE TRIGGER carryon_reply_drafts_retired BEFORE INSERT OR UPDATE ON carryon_reply_drafts FOR EACH ROW EXECUTE FUNCTION carryon_retired();
--> statement-breakpoint
-- Content projects go on as the approved title and description of a promo Short; other kinds are read-only.
CREATE TRIGGER carryon_content_projects_retired BEFORE INSERT OR UPDATE ON carryon_content_projects FOR EACH ROW WHEN (NEW.content_type <> 'short') EXECUTE FUNCTION carryon_retired();
