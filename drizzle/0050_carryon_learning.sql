CREATE TABLE "carryon_learning_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"transcript_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"version" integer NOT NULL,
	"state" text DEFAULT 'needs_review' NOT NULL,
	"content" jsonb NOT NULL,
	"dropped_claims" integer DEFAULT 0 NOT NULL,
	"usage_id" uuid,
	"decided_by_user_id" uuid,
	"decided_at" timestamp (3) with time zone,
	"library_item_id" uuid,
	"linked_by_user_id" uuid,
	"linked_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_learning_drafts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_learning_drafts_version_key" UNIQUE("tenant_id","project_id","kind","version"),
	CONSTRAINT "carryon_learning_drafts_values_valid" CHECK ("carryon_learning_drafts"."kind" IN ('chapters', 'notes', 'quiz')
        AND "carryon_learning_drafts"."state" IN ('needs_review', 'approved', 'rejected')
        AND "carryon_learning_drafts"."version" >= 1
        AND "carryon_learning_drafts"."dropped_claims" >= 0
        AND ("carryon_learning_drafts"."state" = 'needs_review') = ("carryon_learning_drafts"."decided_at" IS NULL)
        AND ("carryon_learning_drafts"."decided_at" IS NULL OR "carryon_learning_drafts"."decided_by_user_id" IS NOT NULL)
        AND ("carryon_learning_drafts"."library_item_id" IS NULL OR ("carryon_learning_drafts"."state" = 'approved' AND "carryon_learning_drafts"."kind" <> 'chapters' AND "carryon_learning_drafts"."linked_at" IS NOT NULL AND "carryon_learning_drafts"."linked_by_user_id" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "carryon_transcripts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"source" text NOT NULL,
	"state" text NOT NULL,
	"youtube_video_id" text,
	"youtube_caption_id" text,
	"track_kind" text,
	"language" text,
	"segments" jsonb,
	"segment_count" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp (3) with time zone,
	"error_code" text,
	"approved_by_user_id" uuid,
	"approved_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_transcripts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_transcripts_values_valid" CHECK ("carryon_transcripts"."source" IN ('youtube_captions', 'uploaded')
        AND "carryon_transcripts"."state" IN ('waiting', 'ready', 'failed', 'discarded')
        AND ("carryon_transcripts"."youtube_video_id" IS NULL OR "carryon_transcripts"."youtube_video_id" ~ '^[A-Za-z0-9_-]{11}$')
        AND ("carryon_transcripts"."youtube_caption_id" IS NULL OR char_length("carryon_transcripts"."youtube_caption_id") BETWEEN 1 AND 200)
        AND ("carryon_transcripts"."track_kind" IS NULL OR "carryon_transcripts"."track_kind" ~ '^[a-z_]{1,20}$')
        AND ("carryon_transcripts"."language" IS NULL OR "carryon_transcripts"."language" ~ '^[A-Za-z-]{1,20}$')
        AND ("carryon_transcripts"."error_code" IS NULL OR "carryon_transcripts"."error_code" ~ '^[a-z0-9_]{1,60}$')
        AND "carryon_transcripts"."segment_count" BETWEEN 0 AND 20000
        AND "carryon_transcripts"."attempts" BETWEEN 0 AND 100
        AND ("carryon_transcripts"."source" <> 'youtube_captions' OR "carryon_transcripts"."youtube_video_id" IS NOT NULL)
        AND ("carryon_transcripts"."state" <> 'ready' OR "carryon_transcripts"."segments" IS NOT NULL)
        AND ("carryon_transcripts"."segments" IS NULL OR "carryon_transcripts"."state" IN ('ready', 'discarded'))
        AND ("carryon_transcripts"."state" <> 'waiting' OR "carryon_transcripts"."next_attempt_at" IS NOT NULL)
        AND ("carryon_transcripts"."approved_at" IS NULL OR ("carryon_transcripts"."state" IN ('ready', 'discarded') AND "carryon_transcripts"."approved_by_user_id" IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "carryon_learning_drafts" ADD CONSTRAINT "carryon_learning_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_learning_drafts" ADD CONSTRAINT "carryon_learning_drafts_usage_id_ai_usage_logs_id_fk" FOREIGN KEY ("usage_id") REFERENCES "public"."ai_usage_logs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_learning_drafts" ADD CONSTRAINT "carryon_learning_drafts_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_learning_drafts" ADD CONSTRAINT "carryon_learning_drafts_linked_by_user_id_users_id_fk" FOREIGN KEY ("linked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_learning_drafts" ADD CONSTRAINT "carryon_learning_drafts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_learning_drafts" ADD CONSTRAINT "carryon_learning_drafts_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_learning_drafts" ADD CONSTRAINT "carryon_learning_drafts_transcript_fk" FOREIGN KEY ("tenant_id","transcript_id") REFERENCES "public"."carryon_transcripts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_transcripts" ADD CONSTRAINT "carryon_transcripts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_transcripts" ADD CONSTRAINT "carryon_transcripts_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_transcripts" ADD CONSTRAINT "carryon_transcripts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_transcripts" ADD CONSTRAINT "carryon_transcripts_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_transcripts_one_active_idx" ON "carryon_transcripts" USING btree ("tenant_id","project_id") WHERE "carryon_transcripts"."state" IN ('waiting', 'ready');--> statement-breakpoint
CREATE INDEX "carryon_transcripts_waiting_idx" ON "carryon_transcripts" USING btree ("next_attempt_at") WHERE "carryon_transcripts"."state" = 'waiting';--> statement-breakpoint
CREATE TRIGGER carryon_transcripts_set_updated_at BEFORE UPDATE ON carryon_transcripts FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER carryon_learning_drafts_set_updated_at BEFORE UPDATE ON carryon_learning_drafts FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION carryon_transcripts_guard() RETURNS trigger AS $$
BEGIN
  -- Phase 36, ADR-0043: transcripts are never deleted; failed or discarded never change; once ready, the text never
  -- changes (drafts cite its segment numbers); the institute, project, source and creator never change.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'transcripts are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.state IN ('failed', 'discarded') THEN
    RAISE EXCEPTION 'a failed or discarded transcript cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.state = 'ready' AND (NEW.segments IS DISTINCT FROM OLD.segments OR NEW.state NOT IN ('ready', 'discarded')) THEN
    RAISE EXCEPTION 'a ready transcript keeps its text' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.project_id, NEW.source, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.project_id, OLD.source, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a transcript keeps its institute, project, source and creator' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_transcripts_guard BEFORE UPDATE OR DELETE ON carryon_transcripts FOR EACH ROW EXECUTE FUNCTION carryon_transcripts_guard();--> statement-breakpoint
CREATE FUNCTION carryon_learning_drafts_guard() RETURNS trigger AS $$
BEGIN
  -- Drafts are history: never deleted; the content never changes; a decision is made once; the library link is set
  -- once.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'learning drafts are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.project_id, NEW.transcript_id, NEW.kind, NEW.version, NEW.content, NEW.dropped_claims,
      NEW.usage_id, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.project_id, OLD.transcript_id, OLD.kind, OLD.version, OLD.content,
      OLD.dropped_claims, OLD.usage_id, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a learning draft never changes its content' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.state <> 'needs_review' AND (NEW.state, NEW.decided_at, NEW.decided_by_user_id)
     IS DISTINCT FROM (OLD.state, OLD.decided_at, OLD.decided_by_user_id) THEN
    RAISE EXCEPTION 'a learning draft is decided once' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.library_item_id IS NOT NULL AND (NEW.library_item_id, NEW.linked_at, NEW.linked_by_user_id)
     IS DISTINCT FROM (OLD.library_item_id, OLD.linked_at, OLD.linked_by_user_id) THEN
    RAISE EXCEPTION 'a learning draft is linked once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_learning_drafts_guard BEFORE UPDATE OR DELETE ON carryon_learning_drafts FOR EACH ROW EXECUTE FUNCTION carryon_learning_drafts_guard();
