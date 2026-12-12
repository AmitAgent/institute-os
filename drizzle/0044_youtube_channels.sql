CREATE TABLE "youtube_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"youtube_channel_id" text NOT NULL,
	"title" text NOT NULL,
	"status" text NOT NULL,
	"scopes" text[] NOT NULL,
	"last_error_code" text,
	"last_checked_at" timestamp (3) with time zone,
	"connected_by_user_id" uuid NOT NULL,
	"connected_at" timestamp (3) with time zone NOT NULL,
	"disconnected_by_user_id" uuid,
	"disconnected_at" timestamp (3) with time zone,
	"revoke_outcome" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "youtube_channels_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "youtube_channels_ids_valid" CHECK ("youtube_channels"."youtube_channel_id" ~ '^[A-Za-z0-9_-]{10,64}$' AND char_length(btrim("youtube_channels"."title")) BETWEEN 1 AND 200),
	CONSTRAINT "youtube_channels_status_valid" CHECK ("youtube_channels"."status" IN ('connected', 'needs_reconnect', 'disconnected')),
	CONSTRAINT "youtube_channels_error_valid" CHECK ("youtube_channels"."last_error_code" IS NULL OR "youtube_channels"."last_error_code" ~ '^[a-z0-9_]{1,60}$'),
	CONSTRAINT "youtube_channels_disconnect_valid" CHECK (("youtube_channels"."status" = 'disconnected') = ("youtube_channels"."disconnected_at" IS NOT NULL AND "youtube_channels"."disconnected_by_user_id" IS NOT NULL AND "youtube_channels"."revoke_outcome" IS NOT NULL) AND ("youtube_channels"."revoke_outcome" IS NULL OR "youtube_channels"."revoke_outcome" IN ('revoked', 'already_invalid', 'no_token', 'failed')))
);
--> statement-breakpoint
CREATE TABLE "youtube_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"access_token_encrypted" text NOT NULL,
	"refresh_token_encrypted" text NOT NULL,
	"access_expires_at" timestamp (3) with time zone NOT NULL,
	"scopes" text[] NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "youtube_credentials_channel_key" UNIQUE("tenant_id","channel_id"),
	CONSTRAINT "youtube_credentials_encrypted" CHECK ("youtube_credentials"."access_token_encrypted" ~ '^v1[.][0-9a-f]{8}[.]' AND "youtube_credentials"."refresh_token_encrypted" ~ '^v1[.][0-9a-f]{8}[.]')
);
--> statement-breakpoint
ALTER TABLE "youtube_channels" ADD CONSTRAINT "youtube_channels_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "youtube_channels" ADD CONSTRAINT "youtube_channels_connected_by_user_id_users_id_fk" FOREIGN KEY ("connected_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "youtube_channels" ADD CONSTRAINT "youtube_channels_disconnected_by_user_id_users_id_fk" FOREIGN KEY ("disconnected_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "youtube_channels" ADD CONSTRAINT "youtube_channels_workspace_fk" FOREIGN KEY ("tenant_id","workspace_id") REFERENCES "public"."carryon_workspaces"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "youtube_credentials" ADD CONSTRAINT "youtube_credentials_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "youtube_credentials" ADD CONSTRAINT "youtube_credentials_channel_fk" FOREIGN KEY ("tenant_id","channel_id") REFERENCES "public"."youtube_channels"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "youtube_channels_one_live_idx" ON "youtube_channels" USING btree ("tenant_id","workspace_id") WHERE "youtube_channels"."status" <> 'disconnected';--> statement-breakpoint
CREATE TRIGGER youtube_channels_set_updated_at BEFORE UPDATE ON youtube_channels FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER youtube_credentials_set_updated_at BEFORE UPDATE ON youtube_credentials FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION youtube_channels_guard() RETURNS trigger AS $$
BEGIN
  -- Channel rows are history (Phase 30, ADR-0037): never deleted; a disconnected channel never changes again; a row
  -- keeps its institute, workspace and YouTube channel.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'YouTube channel records are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'disconnected' THEN
    RAISE EXCEPTION 'a disconnected YouTube channel cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.workspace_id, NEW.youtube_channel_id, NEW.created_at) IS DISTINCT FROM (OLD.tenant_id, OLD.workspace_id, OLD.youtube_channel_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a YouTube channel record keeps its institute, workspace and channel' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER youtube_channels_guard BEFORE UPDATE OR DELETE ON youtube_channels FOR EACH ROW EXECUTE FUNCTION youtube_channels_guard();--> statement-breakpoint
CREATE FUNCTION youtube_credentials_guard() RETURNS trigger AS $$
BEGIN
  -- Tokens stay with their channel (Phase 30): never moved to another institute or channel.
  IF (NEW.tenant_id, NEW.channel_id) IS DISTINCT FROM (OLD.tenant_id, OLD.channel_id) THEN
    RAISE EXCEPTION 'YouTube credentials stay with their channel' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER youtube_credentials_guard BEFORE UPDATE ON youtube_credentials FOR EACH ROW EXECUTE FUNCTION youtube_credentials_guard();
