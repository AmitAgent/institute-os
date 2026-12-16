CREATE TABLE "carryon_chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"youtube_message_id" text NOT NULL,
	"author_name" text NOT NULL,
	"text" text NOT NULL,
	"published_at" timestamp (3) with time zone NOT NULL,
	"category" text NOT NULL,
	"reason" text,
	"handled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_chat_messages_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_chat_messages_values_valid" CHECK ("carryon_chat_messages"."category" IN ('ignored', 'question', 'numerical', 'next_topic', 'technical', 'escalated', 'unclear')
        AND char_length("carryon_chat_messages"."youtube_message_id") BETWEEN 1 AND 200
        AND char_length("carryon_chat_messages"."author_name") <= 100
        AND char_length("carryon_chat_messages"."text") <= 800
        AND ("carryon_chat_messages"."reason" IS NULL OR "carryon_chat_messages"."reason" ~ '^[a-z0-9_]{1,40}$'))
);
--> statement-breakpoint
CREATE TABLE "carryon_chat_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"broadcast_id" uuid NOT NULL,
	"live_chat_id" text NOT NULL,
	"mode" text NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"lesson_context" text NOT NULL,
	"max_drafts" integer NOT NULL,
	"page_token" text,
	"poll_interval_ms" integer DEFAULT 10000 NOT NULL,
	"next_poll_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"last_polled_at" timestamp (3) with time zone,
	"failures" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"messages_seen" integer DEFAULT 0 NOT NULL,
	"drafts_made" integer DEFAULT 0 NOT NULL,
	"started_by_user_id" uuid NOT NULL,
	"stopped_by_user_id" uuid,
	"ended_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_chat_sessions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_chat_sessions_values_valid" CHECK ("carryon_chat_sessions"."mode" IN ('ignore', 'draft_only', 'human_approval')
        AND "carryon_chat_sessions"."state" IN ('running', 'stopped', 'ended')
        AND char_length("carryon_chat_sessions"."lesson_context") BETWEEN 1 AND 4000
        AND "carryon_chat_sessions"."max_drafts" BETWEEN 1 AND 200
        AND "carryon_chat_sessions"."drafts_made" BETWEEN 0 AND "carryon_chat_sessions"."max_drafts"
        AND "carryon_chat_sessions"."messages_seen" >= 0
        AND "carryon_chat_sessions"."poll_interval_ms" BETWEEN 1000 AND 600000
        AND "carryon_chat_sessions"."failures" BETWEEN 0 AND 100
        AND char_length("carryon_chat_sessions"."live_chat_id") BETWEEN 1 AND 200
        AND ("carryon_chat_sessions"."page_token" IS NULL OR char_length("carryon_chat_sessions"."page_token") BETWEEN 1 AND 500)
        AND ("carryon_chat_sessions"."last_error" IS NULL OR "carryon_chat_sessions"."last_error" ~ '^[a-z0-9_]{1,60}$')
        AND ("carryon_chat_sessions"."state" = 'running') = ("carryon_chat_sessions"."ended_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "carryon_reply_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"text" text NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"usage_id" uuid,
	"decided_by_user_id" uuid,
	"decided_at" timestamp (3) with time zone,
	"youtube_reply_id" text,
	"error_code" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_reply_drafts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_reply_drafts_values_valid" CHECK ("carryon_reply_drafts"."state" IN ('pending', 'sent', 'discarded', 'failed')
        AND char_length("carryon_reply_drafts"."text") BETWEEN 1 AND 200
        AND ("carryon_reply_drafts"."error_code" IS NULL OR "carryon_reply_drafts"."error_code" ~ '^[a-z0-9_]{1,60}$')
        AND ("carryon_reply_drafts"."youtube_reply_id" IS NULL OR char_length("carryon_reply_drafts"."youtube_reply_id") BETWEEN 1 AND 200)
        AND ("carryon_reply_drafts"."state" = 'pending') = ("carryon_reply_drafts"."decided_at" IS NULL)
        AND ("carryon_reply_drafts"."state" = 'sent') = ("carryon_reply_drafts"."youtube_reply_id" IS NOT NULL)
        AND ("carryon_reply_drafts"."state" <> 'sent' OR "carryon_reply_drafts"."decided_by_user_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "carryon_chat_messages" ADD CONSTRAINT "carryon_chat_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_chat_messages" ADD CONSTRAINT "carryon_chat_messages_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."carryon_chat_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_chat_sessions" ADD CONSTRAINT "carryon_chat_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_chat_sessions" ADD CONSTRAINT "carryon_chat_sessions_started_by_user_id_users_id_fk" FOREIGN KEY ("started_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_chat_sessions" ADD CONSTRAINT "carryon_chat_sessions_stopped_by_user_id_users_id_fk" FOREIGN KEY ("stopped_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_chat_sessions" ADD CONSTRAINT "carryon_chat_sessions_broadcast_fk" FOREIGN KEY ("tenant_id","broadcast_id") REFERENCES "public"."carryon_live_broadcasts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_reply_drafts" ADD CONSTRAINT "carryon_reply_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_reply_drafts" ADD CONSTRAINT "carryon_reply_drafts_usage_id_ai_usage_logs_id_fk" FOREIGN KEY ("usage_id") REFERENCES "public"."ai_usage_logs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_reply_drafts" ADD CONSTRAINT "carryon_reply_drafts_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_reply_drafts" ADD CONSTRAINT "carryon_reply_drafts_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."carryon_chat_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_reply_drafts" ADD CONSTRAINT "carryon_reply_drafts_message_fk" FOREIGN KEY ("tenant_id","message_id") REFERENCES "public"."carryon_chat_messages"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_chat_messages_once_idx" ON "carryon_chat_messages" USING btree ("session_id","youtube_message_id");--> statement-breakpoint
CREATE INDEX "carryon_chat_messages_session_idx" ON "carryon_chat_messages" USING btree ("tenant_id","session_id","published_at");--> statement-breakpoint
CREATE INDEX "carryon_chat_messages_retention_idx" ON "carryon_chat_messages" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_chat_sessions_one_running_idx" ON "carryon_chat_sessions" USING btree ("tenant_id","broadcast_id") WHERE "carryon_chat_sessions"."state" = 'running';--> statement-breakpoint
CREATE INDEX "carryon_chat_sessions_due_idx" ON "carryon_chat_sessions" USING btree ("next_poll_at") WHERE "carryon_chat_sessions"."state" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "carryon_reply_drafts_one_per_message_idx" ON "carryon_reply_drafts" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "carryon_reply_drafts_session_idx" ON "carryon_reply_drafts" USING btree ("tenant_id","session_id","state");--> statement-breakpoint
CREATE TRIGGER carryon_chat_sessions_set_updated_at BEFORE UPDATE ON carryon_chat_sessions FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER carryon_reply_drafts_set_updated_at BEFORE UPDATE ON carryon_reply_drafts FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION carryon_chat_sessions_guard() RETURNS trigger AS $$
BEGIN
  -- Phase 35, ADR-0042: sessions are kept (counts only, no chat text); a stopped or ended session never runs again;
  -- the institute, broadcast, chat and starter never change.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'chat sessions are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.state <> 'running' AND NEW.state = 'running' THEN
    RAISE EXCEPTION 'a stopped chat session cannot run again; start a new one' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.broadcast_id, NEW.live_chat_id, NEW.started_by_user_id, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.broadcast_id, OLD.live_chat_id, OLD.started_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a chat session keeps its institute, broadcast and starter' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_chat_sessions_guard BEFORE UPDATE OR DELETE ON carryon_chat_sessions FOR EACH ROW EXECUTE FUNCTION carryon_chat_sessions_guard();--> statement-breakpoint
CREATE FUNCTION carryon_reply_drafts_guard() RETURNS trigger AS $$
BEGIN
  -- A decided draft (sent, discarded, failed) never changes; deletion only through the 7-day retention of messages.
  IF TG_OP = 'UPDATE' AND OLD.state <> 'pending' THEN
    RAISE EXCEPTION 'a decided reply draft cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.session_id, NEW.message_id, NEW.usage_id, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.session_id, OLD.message_id, OLD.usage_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a reply draft keeps its message' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_reply_drafts_guard BEFORE UPDATE ON carryon_reply_drafts FOR EACH ROW EXECUTE FUNCTION carryon_reply_drafts_guard();
