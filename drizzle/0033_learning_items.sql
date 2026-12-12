CREATE TABLE "learning_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"subject_id" uuid,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"due_on" date,
	"file_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"published_by_user_id" uuid,
	"published_at" timestamp (3) with time zone,
	"archived_by_user_id" uuid,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "learning_items_tenant_id_pair_branch_key" UNIQUE("tenant_id","id","branch_program_id","branch_id"),
	CONSTRAINT "learning_items_kind_valid" CHECK ("learning_items"."kind" IN ('homework', 'resource')),
	CONSTRAINT "learning_items_status_valid" CHECK ("learning_items"."status" IN ('draft', 'published', 'archived')),
	CONSTRAINT "learning_items_title_valid" CHECK (btrim("learning_items"."title") <> '' AND char_length("learning_items"."title") <= 150),
	CONSTRAINT "learning_items_body_valid" CHECK (char_length("learning_items"."body") <= 5000),
	CONSTRAINT "learning_items_shape" CHECK (("learning_items"."kind" = 'homework' OR ("learning_items"."due_on" IS NULL AND "learning_items"."file_id" IS NOT NULL))
        AND ("learning_items"."kind" = 'resource' OR btrim("learning_items"."body") <> '' OR "learning_items"."file_id" IS NOT NULL)),
	CONSTRAINT "learning_items_published_consistent" CHECK (("learning_items"."published_by_user_id" IS NULL) = ("learning_items"."published_at" IS NULL)
        AND ("learning_items"."status" = 'published') <= ("learning_items"."published_at" IS NOT NULL)
        AND ("learning_items"."status" = 'archived') = ("learning_items"."archived_at" IS NOT NULL)
        AND ("learning_items"."archived_by_user_id" IS NULL) = ("learning_items"."archived_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "resource_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_assignments_target_key" UNIQUE NULLS NOT DISTINCT("tenant_id","item_id","section_id","batch_id"),
	CONSTRAINT "resource_assignments_group_valid" CHECK (("resource_assignments"."section_id" IS NULL) <> ("resource_assignments"."batch_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "learning_items" ADD CONSTRAINT "learning_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_items" ADD CONSTRAINT "learning_items_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_items" ADD CONSTRAINT "learning_items_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_items" ADD CONSTRAINT "learning_items_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_items" ADD CONSTRAINT "learning_items_pair_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_items" ADD CONSTRAINT "learning_items_subject_fk" FOREIGN KEY ("tenant_id","subject_id","branch_program_id") REFERENCES "public"."subjects"("tenant_id","id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_items" ADD CONSTRAINT "learning_items_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "public"."stored_files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_assignments" ADD CONSTRAINT "resource_assignments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_assignments" ADD CONSTRAINT "resource_assignments_item_fk" FOREIGN KEY ("tenant_id","item_id","branch_program_id","branch_id") REFERENCES "public"."learning_items"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_assignments" ADD CONSTRAINT "resource_assignments_section_fk" FOREIGN KEY ("tenant_id","section_id","branch_program_id","branch_id") REFERENCES "public"."school_sections"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_assignments" ADD CONSTRAINT "resource_assignments_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_items_tenant_status_idx" ON "learning_items" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "resource_assignments_item_idx" ON "resource_assignments" USING btree ("tenant_id","item_id");--> statement-breakpoint
CREATE INDEX "resource_assignments_section_idx" ON "resource_assignments" USING btree ("tenant_id","section_id");--> statement-breakpoint
CREATE INDEX "resource_assignments_batch_idx" ON "resource_assignments" USING btree ("tenant_id","batch_id");--> statement-breakpoint
-- Phase 23A.2 (ADR-0030). Items are never deleted. A draft changes freely; publishing needs at least one assignment;
-- after publishing only archiving is allowed. Assignments change only while the item is a draft.
-- Down path (not run automatically): drizzle/down/0033_learning_items.down.sql
CREATE TRIGGER learning_items_set_updated_at BEFORE UPDATE ON learning_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION learning_never_deleted() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'homework and resources are archived, never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_items_never_deleted';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER learning_items_no_delete BEFORE DELETE ON learning_items FOR EACH ROW EXECUTE FUNCTION learning_never_deleted();
--> statement-breakpoint
CREATE FUNCTION learning_items_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'an item starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_items_transition_invalid';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.kind, NEW.branch_program_id, NEW.branch_id, NEW.created_by_user_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.kind, OLD.branch_program_id, OLD.branch_id, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'the kind and branch of an item cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_items_identity_frozen';
  END IF;
  IF NOT ((NEW.status = OLD.status)
       OR (OLD.status = 'draft' AND NEW.status IN ('published', 'archived'))
       OR (OLD.status = 'published' AND NEW.status = 'archived')) THEN
    RAISE EXCEPTION 'an item moves draft → published → archived (or draft → archived), never back'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_items_transition_invalid';
  END IF;
  IF OLD.status <> 'draft' AND (NEW.subject_id, NEW.title, NEW.body, NEW.due_on, NEW.file_id,
      NEW.published_by_user_id, NEW.published_at)
    IS DISTINCT FROM (OLD.subject_id, OLD.title, OLD.body, OLD.due_on, OLD.file_id,
      OLD.published_by_user_id, OLD.published_at) THEN
    RAISE EXCEPTION 'a published item cannot change; archive it and publish a new one'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_items_published_frozen';
  END IF;
  IF OLD.status = 'archived' AND (NEW.archived_by_user_id, NEW.archived_at)
    IS DISTINCT FROM (OLD.archived_by_user_id, OLD.archived_at) THEN
    RAISE EXCEPTION 'an archived item cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_items_published_frozen';
  END IF;
  IF NEW.status = 'published' AND OLD.status = 'draft' AND NOT EXISTS (
      SELECT 1 FROM resource_assignments a WHERE a.tenant_id = NEW.tenant_id AND a.item_id = NEW.id) THEN
    RAISE EXCEPTION 'choose at least one class or batch before publishing'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_items_needs_audience';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER learning_items_guard BEFORE INSERT OR UPDATE ON learning_items FOR EACH ROW EXECUTE FUNCTION learning_items_guard();
--> statement-breakpoint
CREATE FUNCTION resource_assignments_guard() RETURNS trigger AS $$
DECLARE
  target resource_assignments;
  item_status text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'an assignment never changes; remove it and add another while the item is a draft'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'resource_assignments_frozen';
  END IF;
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT i.status INTO item_status FROM learning_items i
    WHERE i.tenant_id = target.tenant_id AND i.id = target.item_id FOR SHARE;
  IF item_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'who an item is for is fixed once it is published'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'resource_assignments_frozen';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.batch_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM coaching_batches b JOIN coaching_courses c ON c.tenant_id = b.tenant_id AND c.id = b.course_id
      WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id
        AND c.branch_program_id = NEW.branch_program_id AND c.branch_id = NEW.branch_id) THEN
    RAISE EXCEPTION 'the batch must belong to the item''s branch and program'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'resource_assignments_batch_pair';
  END IF;
  RETURN target;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER resource_assignments_guard BEFORE INSERT OR UPDATE OR DELETE ON resource_assignments FOR EACH ROW EXECUTE FUNCTION resource_assignments_guard();
