CREATE TABLE "institute_presets" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"board" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"config" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institute_presets_key_format" CHECK ("institute_presets"."key" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("institute_presets"."key") BETWEEN 2 AND 40),
	CONSTRAINT "institute_presets_text_valid" CHECK (btrim("institute_presets"."name") <> '' AND char_length("institute_presets"."name") <= 80 AND btrim("institute_presets"."board") <> '' AND char_length("institute_presets"."board") <= 80),
	CONSTRAINT "institute_presets_version_valid" CHECK ("institute_presets"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "institute_profiles" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"preset_key" text NOT NULL,
	"preset_version" integer NOT NULL,
	"board" text NOT NULL,
	"languages" text[] NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institute_profiles_languages_valid" CHECK (cardinality("institute_profiles"."languages") BETWEEN 1 AND 2 AND "institute_profiles"."languages" <@ ARRAY['en', 'hi']::text[]),
	CONSTRAINT "institute_profiles_board_valid" CHECK (btrim("institute_profiles"."board") <> '' AND char_length("institute_profiles"."board") <= 80)
);
--> statement-breakpoint
CREATE TABLE "onboarding_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"step" text NOT NULL,
	"note" text NOT NULL,
	"confirmed_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "onboarding_confirmations_step_valid" CHECK ("onboarding_confirmations"."step" IN ('backups', 'training')),
	CONSTRAINT "onboarding_confirmations_note_valid" CHECK (btrim("onboarding_confirmations"."note") <> '' AND char_length("onboarding_confirmations"."note") <= 300)
);
--> statement-breakpoint
CREATE TABLE "shared_resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_tenant_id" uuid NOT NULL,
	"source_reference_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"board" text DEFAULT '' NOT NULL,
	"subject_name" text DEFAULT '' NOT NULL,
	"excerpt" text DEFAULT '' NOT NULL,
	"url" text,
	"authorised_use" text NOT NULL,
	"shared_by_user_id" uuid NOT NULL,
	"withdrawn" boolean DEFAULT false NOT NULL,
	"withdrawn_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shared_resources_kind_valid" CHECK ("shared_resources"."kind" IN ('worksheet', 'video', 'teacher_note')),
	CONSTRAINT "shared_resources_use_valid" CHECK ("shared_resources"."authorised_use" IN ('teacher_authored', 'open_licence')),
	CONSTRAINT "shared_resources_text_valid" CHECK (btrim("shared_resources"."title") <> '' AND char_length("shared_resources"."title") <= 200 AND char_length("shared_resources"."board") <= 80
        AND char_length("shared_resources"."subject_name") <= 80 AND char_length("shared_resources"."excerpt") <= 4000
        AND ("shared_resources"."url" IS NULL OR (char_length("shared_resources"."url") <= 500 AND "shared_resources"."url" ~ '^https://'))
        AND ("shared_resources"."excerpt" <> '' OR "shared_resources"."url" IS NOT NULL)),
	CONSTRAINT "shared_resources_withdrawn_valid" CHECK ("shared_resources"."withdrawn" = ("shared_resources"."withdrawn_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "support_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"topic" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"screen" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"response" text,
	"responded_at" timestamp (3) with time zone,
	"closed_at" timestamp (3) with time zone,
	"raised_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_requests_topic_valid" CHECK ("support_requests"."topic" IN ('question', 'problem', 'training', 'data')),
	CONSTRAINT "support_requests_text_valid" CHECK (btrim("support_requests"."subject") <> '' AND char_length("support_requests"."subject") <= 120
        AND btrim("support_requests"."body") <> '' AND char_length("support_requests"."body") <= 2000
        AND char_length("support_requests"."screen") <= 200 AND ("support_requests"."screen" = '' OR "support_requests"."screen" ~ '^/admin(/[A-Za-z0-9_-]+)*$')),
	CONSTRAINT "support_requests_status_valid" CHECK ("support_requests"."status" IN ('open', 'answered', 'closed')),
	CONSTRAINT "support_requests_response_valid" CHECK (("support_requests"."response" IS NULL) = ("support_requests"."responded_at" IS NULL)
        AND ("support_requests"."response" IS NULL OR (btrim("support_requests"."response") <> '' AND char_length("support_requests"."response") <= 2000))
        AND ("support_requests"."status" <> 'answered' OR "support_requests"."response" IS NOT NULL)
        AND ("support_requests"."status" = 'closed') = ("support_requests"."closed_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "institute_profiles" ADD CONSTRAINT "institute_profiles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institute_profiles" ADD CONSTRAINT "institute_profiles_preset_key_institute_presets_key_fk" FOREIGN KEY ("preset_key") REFERENCES "public"."institute_presets"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_confirmations" ADD CONSTRAINT "onboarding_confirmations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_confirmations" ADD CONSTRAINT "onboarding_confirmations_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_resources" ADD CONSTRAINT "shared_resources_source_tenant_id_tenants_id_fk" FOREIGN KEY ("source_tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_resources" ADD CONSTRAINT "shared_resources_shared_by_user_id_users_id_fk" FOREIGN KEY ("shared_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_resources" ADD CONSTRAINT "shared_resources_source_fk" FOREIGN KEY ("source_tenant_id","source_reference_id") REFERENCES "public"."resource_references"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_raised_by_user_id_users_id_fk" FOREIGN KEY ("raised_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "onboarding_confirmations_tenant_step_idx" ON "onboarding_confirmations" USING btree ("tenant_id","step","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shared_resources_live_key" ON "shared_resources" USING btree ("source_tenant_id","source_reference_id") WHERE NOT "shared_resources"."withdrawn";--> statement-breakpoint
CREATE INDEX "shared_resources_live_idx" ON "shared_resources" USING btree ("board","subject_name") WHERE NOT "shared_resources"."withdrawn";--> statement-breakpoint
CREATE INDEX "support_requests_tenant_status_idx" ON "support_requests" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
-- Phase 66 (ADR-0071): repeatability and growth. Hand-written rules below.
CREATE TRIGGER institute_presets_set_updated_at BEFORE UPDATE ON institute_presets FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER institute_profiles_set_updated_at BEFORE UPDATE ON institute_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER support_requests_set_updated_at BEFORE UPDATE ON support_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Presets are referred to by institutes: never deleted, and the version only goes up.
CREATE FUNCTION institute_presets_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'presets are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'institute_presets_kept';
  END IF;
  IF NEW.key IS DISTINCT FROM OLD.key OR NEW.version < OLD.version THEN
    RAISE EXCEPTION 'a preset keeps its key and its version only goes up'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'institute_presets_versioned';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER institute_presets_guard BEFORE UPDATE OR DELETE ON institute_presets FOR EACH ROW EXECUTE FUNCTION institute_presets_guard();
--> statement-breakpoint
-- Which preset an institute came from is a fact of its history.
CREATE FUNCTION institute_profiles_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'the profile is kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'institute_profiles_kept';
  END IF;
  IF (NEW.tenant_id, NEW.preset_key, NEW.preset_version, NEW.created_at)
    IS DISTINCT FROM (OLD.tenant_id, OLD.preset_key, OLD.preset_version, OLD.created_at) THEN
    RAISE EXCEPTION 'the preset an institute was created from does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'institute_profiles_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER institute_profiles_guard BEFORE UPDATE OR DELETE ON institute_profiles FOR EACH ROW EXECUTE FUNCTION institute_profiles_guard();
--> statement-breakpoint
CREATE FUNCTION growth_append_only_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'rows of % are only ever added', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_append_only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER onboarding_confirmations_append_only BEFORE UPDATE OR DELETE ON onboarding_confirmations FOR EACH ROW EXECUTE FUNCTION growth_append_only_guard();
--> statement-breakpoint
-- A support request keeps its question; it is answered (perhaps again) until it is closed, and closed is final.
CREATE FUNCTION support_requests_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'support requests are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_requests_kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' OR NEW.response IS NOT NULL THEN
      RAISE EXCEPTION 'a support request starts open, without an answer'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'support_requests_new';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'a closed request does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_requests_closed';
  END IF;
  IF (NEW.tenant_id, NEW.topic, NEW.subject, NEW.body, NEW.screen, NEW.raised_by_user_id, NEW.created_at)
    IS DISTINCT FROM (OLD.tenant_id, OLD.topic, OLD.subject, OLD.body, OLD.screen, OLD.raised_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'the question of a support request does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_requests_question_frozen';
  END IF;
  IF NEW.status = 'open' AND OLD.status <> 'open' THEN
    RAISE EXCEPTION 'an answered request is not reopened; ask again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'support_requests_status_order';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER support_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON support_requests FOR EACH ROW EXECUTE FUNCTION support_requests_guard();
--> statement-breakpoint
-- A shared item is a fixed copy; the only change is withdrawing it, once.
CREATE FUNCTION shared_resources_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shared items are withdrawn, not deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'shared_resources_kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.withdrawn THEN
      RAISE EXCEPTION 'a shared item starts live'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'shared_resources_new';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.withdrawn THEN
    RAISE EXCEPTION 'a withdrawn item does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'shared_resources_withdrawn_final';
  END IF;
  IF (NEW.id, NEW.source_tenant_id, NEW.source_reference_id, NEW.kind, NEW.title, NEW.board, NEW.subject_name,
      NEW.excerpt, NEW.url, NEW.authorised_use, NEW.shared_by_user_id, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.source_tenant_id, OLD.source_reference_id, OLD.kind, OLD.title, OLD.board,
      OLD.subject_name, OLD.excerpt, OLD.url, OLD.authorised_use, OLD.shared_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a shared item does not change; withdraw it and share again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'shared_resources_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER shared_resources_guard BEFORE INSERT OR UPDATE OR DELETE ON shared_resources FOR EACH ROW EXECUTE FUNCTION shared_resources_guard();
