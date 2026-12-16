CREATE TABLE "carryon_live_broadcasts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"metadata_version" integer NOT NULL,
	"state" text DEFAULT 'creating' NOT NULL,
	"scheduled_start_at" timestamp (3) with time zone NOT NULL,
	"privacy" text NOT NULL,
	"youtube_broadcast_id" text,
	"stream_id" text NOT NULL,
	"stream_title" text,
	"association" text,
	"life_cycle_status" text,
	"live_chat_id" text,
	"error_code" text,
	"last_synced_at" timestamp (3) with time zone,
	"confirmed_by_user_id" uuid NOT NULL,
	"cancelled_by_user_id" uuid,
	"cancelled_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_live_broadcasts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_live_broadcasts_values_valid" CHECK ("carryon_live_broadcasts"."state" IN ('creating', 'scheduled', 'failed', 'cancelled')
        AND "carryon_live_broadcasts"."privacy" IN ('private', 'unlisted')
        AND ("carryon_live_broadcasts"."association" IS NULL OR "carryon_live_broadcasts"."association" IN ('bound', 'missing'))
        AND ("carryon_live_broadcasts"."youtube_broadcast_id" IS NULL OR "carryon_live_broadcasts"."youtube_broadcast_id" ~ '^[A-Za-z0-9_-]{11}$')
        AND "carryon_live_broadcasts"."stream_id" ~ '^[A-Za-z0-9_-]{1,100}$'
        AND ("carryon_live_broadcasts"."stream_title" IS NULL OR char_length("carryon_live_broadcasts"."stream_title") BETWEEN 1 AND 200)
        AND ("carryon_live_broadcasts"."life_cycle_status" IS NULL OR "carryon_live_broadcasts"."life_cycle_status" ~ '^[a-zA-Z_]{1,40}$')
        AND ("carryon_live_broadcasts"."live_chat_id" IS NULL OR char_length("carryon_live_broadcasts"."live_chat_id") BETWEEN 1 AND 200)
        AND ("carryon_live_broadcasts"."error_code" IS NULL OR "carryon_live_broadcasts"."error_code" ~ '^[a-z0-9_]{1,60}$')),
	CONSTRAINT "carryon_live_broadcasts_state_valid" CHECK (("carryon_live_broadcasts"."state" <> 'scheduled' OR ("carryon_live_broadcasts"."youtube_broadcast_id" IS NOT NULL AND "carryon_live_broadcasts"."association" IS NOT NULL))
        AND ("carryon_live_broadcasts"."state" = 'cancelled') = ("carryon_live_broadcasts"."cancelled_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "carryon_live_broadcasts" ADD CONSTRAINT "carryon_live_broadcasts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_live_broadcasts" ADD CONSTRAINT "carryon_live_broadcasts_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_live_broadcasts" ADD CONSTRAINT "carryon_live_broadcasts_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_live_broadcasts" ADD CONSTRAINT "carryon_live_broadcasts_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_live_broadcasts_one_active_idx" ON "carryon_live_broadcasts" USING btree ("tenant_id","project_id") WHERE "carryon_live_broadcasts"."state" IN ('creating', 'scheduled');--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_live_broadcasts_youtube_idx" ON "carryon_live_broadcasts" USING btree ("youtube_broadcast_id") WHERE "carryon_live_broadcasts"."youtube_broadcast_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "carryon_live_broadcasts_sync_idx" ON "carryon_live_broadcasts" USING btree ("state","scheduled_start_at") WHERE "carryon_live_broadcasts"."state" = 'scheduled';--> statement-breakpoint
CREATE TRIGGER carryon_live_broadcasts_set_updated_at BEFORE UPDATE ON carryon_live_broadcasts FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION carryon_live_broadcasts_guard() RETURNS trigger AS $$
BEGIN
  -- Live classes are history (Phase 34, ADR-0041): never deleted; failed or cancelled never change again; a row keeps
  -- its institute, project, version and confirmer; a YouTube broadcast id, once known, never changes.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'live classes are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.state IN ('failed', 'cancelled') THEN
    RAISE EXCEPTION 'a failed or cancelled live class cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.project_id, NEW.metadata_version, NEW.confirmed_by_user_id, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.project_id, OLD.metadata_version, OLD.confirmed_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a live class keeps its institute, project, version and confirmer' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.youtube_broadcast_id IS NOT NULL AND NEW.youtube_broadcast_id IS DISTINCT FROM OLD.youtube_broadcast_id THEN
    RAISE EXCEPTION 'a live class keeps its YouTube broadcast' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_live_broadcasts_guard BEFORE UPDATE OR DELETE ON carryon_live_broadcasts FOR EACH ROW EXECUTE FUNCTION carryon_live_broadcasts_guard();
