CREATE TABLE "concept_prerequisites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"prerequisite_concept_id" uuid NOT NULL,
	"relation" text NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp (3) with time zone,
	"retired_by_user_id" uuid,
	"retired_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "concept_prerequisites_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "concept_prerequisites_not_self" CHECK ("concept_prerequisites"."concept_id" <> "concept_prerequisites"."prerequisite_concept_id"),
	CONSTRAINT "concept_prerequisites_relation_valid" CHECK ("concept_prerequisites"."relation" IN ('requires', 'helps')),
	CONSTRAINT "concept_prerequisites_status_valid" CHECK ("concept_prerequisites"."status" IN ('draft', 'reviewed', 'retired')),
	CONSTRAINT "concept_prerequisites_source_valid" CHECK ("concept_prerequisites"."source" IN ('teacher', 'ai_draft')),
	CONSTRAINT "concept_prerequisites_reviewed_consistent" CHECK (("concept_prerequisites"."reviewed_by_user_id" IS NULL) = ("concept_prerequisites"."reviewed_at" IS NULL)
    AND ("concept_prerequisites"."status" = 'reviewed') <= ("concept_prerequisites"."reviewed_at" IS NOT NULL)),
	CONSTRAINT "concept_prerequisites_retired_consistent" CHECK (("concept_prerequisites"."status" = 'retired') = ("concept_prerequisites"."retired_at" IS NOT NULL)
        AND ("concept_prerequisites"."retired_by_user_id" IS NULL) = ("concept_prerequisites"."retired_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "learning_objectives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"statement" text NOT NULL,
	"evidence_type" text NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp (3) with time zone,
	"retired_by_user_id" uuid,
	"retired_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_objectives_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "learning_objectives_tenant_id_concept_key" UNIQUE("tenant_id","id","concept_id"),
	CONSTRAINT "learning_objectives_statement_valid" CHECK (btrim("learning_objectives"."statement") <> '' AND char_length("learning_objectives"."statement") <= 300),
	CONSTRAINT "learning_objectives_evidence_valid" CHECK ("learning_objectives"."evidence_type" IN ('oral', 'written', 'worked_solution', 'diagram', 'practical', 'choice')),
	CONSTRAINT "learning_objectives_status_valid" CHECK ("learning_objectives"."status" IN ('draft', 'reviewed', 'retired')),
	CONSTRAINT "learning_objectives_source_valid" CHECK ("learning_objectives"."source" IN ('teacher', 'ai_draft')),
	CONSTRAINT "learning_objectives_reviewed_consistent" CHECK (("learning_objectives"."reviewed_by_user_id" IS NULL) = ("learning_objectives"."reviewed_at" IS NULL)
    AND ("learning_objectives"."status" = 'reviewed') <= ("learning_objectives"."reviewed_at" IS NOT NULL)),
	CONSTRAINT "learning_objectives_retired_consistent" CHECK (("learning_objectives"."status" = 'retired') = ("learning_objectives"."retired_at" IS NOT NULL)
        AND ("learning_objectives"."retired_by_user_id" IS NULL) = ("learning_objectives"."retired_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "lesson_concept_references" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lesson_concept_id" uuid NOT NULL,
	"reference_id" uuid NOT NULL,
	"pages" text DEFAULT '' NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_concept_references_key" UNIQUE("tenant_id","lesson_concept_id","reference_id"),
	CONSTRAINT "lesson_concept_references_pages_valid" CHECK (char_length("lesson_concept_references"."pages") <= 60)
);
--> statement-breakpoint
CREATE TABLE "resource_references" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"subject_id" uuid,
	"branch_program_id" uuid,
	"board" text DEFAULT '' NOT NULL,
	"edition" text DEFAULT '' NOT NULL,
	"page_from" integer,
	"page_to" integer,
	"url" text,
	"learning_item_id" uuid,
	"file_id" uuid,
	"excerpt" text DEFAULT '' NOT NULL,
	"authorised_use" text,
	"authorised_by_user_id" uuid,
	"authorised_at" timestamp (3) with time zone,
	"note" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"published_by_user_id" uuid,
	"published_at" timestamp (3) with time zone,
	"archived_by_user_id" uuid,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_references_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "resource_references_kind_valid" CHECK ("resource_references"."kind" IN ('textbook', 'worksheet', 'video', 'teacher_note')),
	CONSTRAINT "resource_references_title_valid" CHECK (btrim("resource_references"."title") <> '' AND char_length("resource_references"."title") <= 200),
	CONSTRAINT "resource_references_subject_pair" CHECK (("resource_references"."subject_id" IS NULL) = ("resource_references"."branch_program_id" IS NULL)),
	CONSTRAINT "resource_references_details_valid" CHECK (char_length("resource_references"."board") <= 80 AND char_length("resource_references"."edition") <= 80 AND char_length("resource_references"."note") <= 1000
        AND ("resource_references"."url" IS NULL OR (char_length("resource_references"."url") <= 500 AND "resource_references"."url" ~ '^https://'))),
	CONSTRAINT "resource_references_pages_valid" CHECK (("resource_references"."page_from" IS NULL OR "resource_references"."page_from" >= 1) AND ("resource_references"."page_to" IS NULL OR ("resource_references"."page_from" IS NOT NULL AND "resource_references"."page_to" >= "resource_references"."page_from" AND "resource_references"."page_to" <= 5000))),
	CONSTRAINT "resource_references_no_book_text" CHECK (char_length("resource_references"."excerpt") <= 4000 AND ("resource_references"."kind" <> 'textbook' OR "resource_references"."excerpt" = '')),
	CONSTRAINT "resource_references_authorised_use_valid" CHECK (("resource_references"."authorised_use" IS NULL OR "resource_references"."authorised_use" IN ('institute_owned', 'publisher_licence', 'open_licence', 'teacher_authored'))
        AND ("resource_references"."authorised_use" IS NULL) = ("resource_references"."authorised_at" IS NULL)
        AND ("resource_references"."authorised_by_user_id" IS NULL) = ("resource_references"."authorised_at" IS NULL)
        AND ("resource_references"."kind" <> 'textbook' OR "resource_references"."authorised_use" IS DISTINCT FROM 'teacher_authored')),
	CONSTRAINT "resource_references_status_valid" CHECK ("resource_references"."status" IN ('draft', 'published', 'archived')),
	CONSTRAINT "resource_references_published_consistent" CHECK (("resource_references"."published_by_user_id" IS NULL) = ("resource_references"."published_at" IS NULL)
        AND ("resource_references"."status" = 'published') <= ("resource_references"."published_at" IS NOT NULL)
        AND ("resource_references"."status" = 'archived') = ("resource_references"."archived_at" IS NOT NULL)
        AND ("resource_references"."archived_by_user_id" IS NULL) = ("resource_references"."archived_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "education_ai_usage" DROP CONSTRAINT "education_ai_usage_purpose_valid";--> statement-breakpoint
ALTER TABLE "concept_prerequisites" ADD CONSTRAINT "concept_prerequisites_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_prerequisites" ADD CONSTRAINT "concept_prerequisites_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_prerequisites" ADD CONSTRAINT "concept_prerequisites_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_prerequisites" ADD CONSTRAINT "concept_prerequisites_retired_by_user_id_users_id_fk" FOREIGN KEY ("retired_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_prerequisites" ADD CONSTRAINT "concept_prerequisites_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_prerequisites" ADD CONSTRAINT "concept_prerequisites_prerequisite_fk" FOREIGN KEY ("tenant_id","prerequisite_concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_objectives" ADD CONSTRAINT "learning_objectives_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_objectives" ADD CONSTRAINT "learning_objectives_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_objectives" ADD CONSTRAINT "learning_objectives_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_objectives" ADD CONSTRAINT "learning_objectives_retired_by_user_id_users_id_fk" FOREIGN KEY ("retired_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_objectives" ADD CONSTRAINT "learning_objectives_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_concept_references" ADD CONSTRAINT "lesson_concept_references_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_concept_references" ADD CONSTRAINT "lesson_concept_references_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_concept_references" ADD CONSTRAINT "lesson_concept_references_concept_fk" FOREIGN KEY ("tenant_id","lesson_concept_id") REFERENCES "public"."lesson_concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_concept_references" ADD CONSTRAINT "lesson_concept_references_reference_fk" FOREIGN KEY ("tenant_id","reference_id") REFERENCES "public"."resource_references"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_references" ADD CONSTRAINT "resource_references_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_references" ADD CONSTRAINT "resource_references_authorised_by_user_id_users_id_fk" FOREIGN KEY ("authorised_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_references" ADD CONSTRAINT "resource_references_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_references" ADD CONSTRAINT "resource_references_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_references" ADD CONSTRAINT "resource_references_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_references" ADD CONSTRAINT "resource_references_subject_fk" FOREIGN KEY ("tenant_id","subject_id","branch_program_id") REFERENCES "public"."subjects"("tenant_id","id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_references" ADD CONSTRAINT "resource_references_item_fk" FOREIGN KEY ("tenant_id","learning_item_id") REFERENCES "public"."learning_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_references" ADD CONSTRAINT "resource_references_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "public"."stored_files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "concept_prerequisites_pair_key" ON "concept_prerequisites" USING btree ("tenant_id","concept_id","prerequisite_concept_id") WHERE "concept_prerequisites"."status" <> 'retired';--> statement-breakpoint
CREATE INDEX "concept_prerequisites_prerequisite_idx" ON "concept_prerequisites" USING btree ("tenant_id","prerequisite_concept_id");--> statement-breakpoint
CREATE INDEX "learning_objectives_concept_idx" ON "learning_objectives" USING btree ("tenant_id","concept_id","status");--> statement-breakpoint
CREATE INDEX "lesson_concept_references_reference_idx" ON "lesson_concept_references" USING btree ("tenant_id","reference_id");--> statement-breakpoint
CREATE INDEX "resource_references_tenant_status_idx" ON "resource_references" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "resource_references_subject_idx" ON "resource_references" USING btree ("tenant_id","subject_id");--> statement-breakpoint
ALTER TABLE "education_ai_usage" ADD CONSTRAINT "education_ai_usage_purpose_valid" CHECK ("education_ai_usage"."purpose" IN ('structure_note', 'suggest_objectives', 'draft_activity'));--> statement-breakpoint
CREATE TRIGGER learning_objectives_set_updated_at BEFORE UPDATE ON learning_objectives FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER concept_prerequisites_set_updated_at BEFORE UPDATE ON concept_prerequisites FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER resource_references_set_updated_at BEFORE UPDATE ON resource_references FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION curriculum_never_deleted() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'objectives, prerequisites and references are retired or archived, never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_kept';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER learning_objectives_no_delete BEFORE DELETE ON learning_objectives FOR EACH ROW EXECUTE FUNCTION curriculum_never_deleted();
--> statement-breakpoint
CREATE TRIGGER concept_prerequisites_no_delete BEFORE DELETE ON concept_prerequisites FOR EACH ROW EXECUTE FUNCTION curriculum_never_deleted();
--> statement-breakpoint
CREATE TRIGGER resource_references_no_delete BEFORE DELETE ON resource_references FOR EACH ROW EXECUTE FUNCTION curriculum_never_deleted();
--> statement-breakpoint
-- Objectives and prerequisites: an AI draft starts as a draft; once reviewed the content is frozen; retired is final.
CREATE FUNCTION curriculum_review_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'retired' OR (NEW.source = 'ai_draft' AND NEW.status <> 'draft') THEN
      RAISE EXCEPTION 'an AI suggestion starts as a draft for a teacher to review'
        USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_review_required';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT ((NEW.status = OLD.status)
       OR (OLD.status = 'draft' AND NEW.status IN ('reviewed', 'retired'))
       OR (OLD.status = 'reviewed' AND NEW.status = 'retired')) THEN
    RAISE EXCEPTION 'moves draft → reviewed → retired (or draft → retired), never back'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_transition_invalid';
  END IF;
  IF OLD.status <> 'draft' AND (to_jsonb(NEW) - ARRAY['status', 'retired_by_user_id', 'retired_at', 'updated_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'retired_by_user_id', 'retired_at', 'updated_at']) THEN
    RAISE EXCEPTION 'a reviewed entry cannot change; retire it and add another'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_frozen';
  END IF;
  IF OLD.status = 'retired' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a retired entry cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_frozen';
  END IF;
  IF (to_jsonb(NEW) -> 'concept_id', to_jsonb(NEW) -> 'prerequisite_concept_id', NEW.source, NEW.created_by_user_id)
      IS DISTINCT FROM (to_jsonb(OLD) -> 'concept_id', to_jsonb(OLD) -> 'prerequisite_concept_id', OLD.source, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'the concept and the source never change'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER learning_objectives_guard BEFORE INSERT OR UPDATE ON learning_objectives FOR EACH ROW EXECUTE FUNCTION curriculum_review_guard();
--> statement-breakpoint
CREATE TRIGGER concept_prerequisites_guard BEFORE INSERT OR UPDATE ON concept_prerequisites FOR EACH ROW EXECUTE FUNCTION curriculum_review_guard();
--> statement-breakpoint
-- A prerequisite chain may never lead back to the concept (A needs B needs … needs A). One lock per institute so two
-- links added at the same moment cannot make a cycle together.
CREATE FUNCTION concept_prerequisites_no_cycle() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'retired' THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('concept_prerequisites:' || NEW.tenant_id::text, 0));
  IF EXISTS (
    WITH RECURSIVE chain(concept_id) AS (
      SELECT NEW.prerequisite_concept_id
      UNION
      SELECT p.prerequisite_concept_id FROM concept_prerequisites p
        JOIN chain c ON p.concept_id = c.concept_id
        WHERE p.tenant_id = NEW.tenant_id AND p.status <> 'retired' AND p.id <> NEW.id
    )
    SELECT 1 FROM chain WHERE concept_id = NEW.concept_id
  ) THEN
    RAISE EXCEPTION 'that prerequisite would make a loop: the concept would end up needing itself'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'concept_prerequisites_no_cycle';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER concept_prerequisites_no_cycle BEFORE INSERT OR UPDATE OF status, concept_id, prerequisite_concept_id ON concept_prerequisites FOR EACH ROW EXECUTE FUNCTION concept_prerequisites_no_cycle();
--> statement-breakpoint
CREATE FUNCTION resource_references_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'a reference starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'resource_references_transition_invalid';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.kind, NEW.created_by_user_id) IS DISTINCT FROM (OLD.tenant_id, OLD.kind, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'the kind of a reference cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'resource_references_identity_frozen';
  END IF;
  IF NOT ((NEW.status = OLD.status)
       OR (OLD.status = 'draft' AND NEW.status IN ('published', 'archived'))
       OR (OLD.status = 'published' AND NEW.status = 'archived')) THEN
    RAISE EXCEPTION 'a reference moves draft → published → archived (or draft → archived), never back'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'resource_references_transition_invalid';
  END IF;
  -- The authorised use is recorded once and never changed.
  IF OLD.authorised_use IS NOT NULL AND (NEW.authorised_use, NEW.authorised_by_user_id, NEW.authorised_at)
      IS DISTINCT FROM (OLD.authorised_use, OLD.authorised_by_user_id, OLD.authorised_at) THEN
    RAISE EXCEPTION 'the authorised use of a reference is recorded once; archive it and add another'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'resource_references_published_frozen';
  END IF;
  IF OLD.status <> 'draft' AND (to_jsonb(NEW) - ARRAY['status', 'archived_by_user_id', 'archived_at', 'updated_at',
        'authorised_use', 'authorised_by_user_id', 'authorised_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'archived_by_user_id', 'archived_at', 'updated_at',
        'authorised_use', 'authorised_by_user_id', 'authorised_at']) THEN
    RAISE EXCEPTION 'a published reference cannot change; archive it and add another'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'resource_references_published_frozen';
  END IF;
  IF OLD.status = 'archived' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'an archived reference cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'resource_references_published_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER resource_references_guard BEFORE INSERT OR UPDATE ON resource_references FOR EACH ROW EXECUTE FUNCTION resource_references_guard();
--> statement-breakpoint
-- An attachment points at an accepted lesson concept and a published reference; it never changes.
CREATE FUNCTION lesson_concept_references_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'an attached reference never changes; remove it and attach another'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_concept_references_frozen';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM lesson_concepts c WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.lesson_concept_id
      AND c.review_status = 'accepted') THEN
    RAISE EXCEPTION 'references attach only to accepted concepts'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_concept_references_target_invalid';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM resource_references r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.reference_id
      AND r.status = 'published') THEN
    RAISE EXCEPTION 'only a published reference can be attached'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_concept_references_target_invalid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER lesson_concept_references_guard BEFORE INSERT OR UPDATE ON lesson_concept_references FOR EACH ROW EXECUTE FUNCTION lesson_concept_references_guard();
