CREATE TABLE "task_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_attachments_file_key" UNIQUE("tenant_id","file_id")
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid,
	"title" text NOT NULL,
	"description" text,
	"resource_type" text,
	"resource_id" uuid,
	"assignee_membership_id" uuid NOT NULL,
	"due_on" date,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"requires_review" boolean DEFAULT false NOT NULL,
	"completion_note" text,
	"completed_at" timestamp (3) with time zone,
	"closed_at" timestamp (3) with time zone,
	"reviewed_by_user_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "tasks_title_valid" CHECK (char_length(btrim("tasks"."title")) BETWEEN 1 AND 200),
	CONSTRAINT "tasks_description_valid" CHECK ("tasks"."description" IS NULL OR char_length("tasks"."description") BETWEEN 1 AND 4000),
	CONSTRAINT "tasks_resource_valid" CHECK (("tasks"."resource_type" IS NULL) = ("tasks"."resource_id" IS NULL) AND ("tasks"."resource_type" IS NULL OR "tasks"."resource_type" IN ('student', 'guardian', 'payment', 'fee_invoice', 'fee_structure'))),
	CONSTRAINT "tasks_priority_valid" CHECK ("tasks"."priority" IN ('low', 'normal', 'high', 'urgent')),
	CONSTRAINT "tasks_status_valid" CHECK ("tasks"."status" IN ('open', 'in_progress', 'completed', 'closed', 'cancelled')),
	CONSTRAINT "tasks_completion_valid" CHECK (("tasks"."completion_note" IS NULL OR char_length("tasks"."completion_note") BETWEEN 1 AND 2000) AND (("tasks"."status" IN ('completed', 'closed')) = ("tasks"."completed_at" IS NOT NULL AND "tasks"."completion_note" IS NOT NULL) OR "tasks"."status" = 'cancelled')),
	CONSTRAINT "tasks_closed_valid" CHECK (("tasks"."status" IN ('closed', 'cancelled')) = ("tasks"."closed_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "stored_files" DROP CONSTRAINT "stored_files_purpose_valid";--> statement-breakpoint
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_task_fk" FOREIGN KEY ("tenant_id","task_id") REFERENCES "public"."tasks"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "public"."stored_files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_fk" FOREIGN KEY ("tenant_id","assignee_membership_id") REFERENCES "public"."tenant_memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_attachments_task_idx" ON "task_attachments" USING btree ("tenant_id","task_id");--> statement-breakpoint
CREATE INDEX "tasks_assignee_idx" ON "tasks" USING btree ("tenant_id","assignee_membership_id","status");--> statement-breakpoint
CREATE INDEX "tasks_status_idx" ON "tasks" USING btree ("tenant_id","status","due_on");--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_purpose_valid" CHECK ("stored_files"."purpose" IN ('homework', 'resource', 'task'));--> statement-breakpoint
CREATE FUNCTION tasks_guard() RETURNS trigger AS $$
BEGIN
  -- Tasks are never deleted, and a closed or cancelled task never changes (Phase 27A.1). History is the audit log.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tasks are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('closed', 'cancelled') THEN
    RAISE EXCEPTION 'a % task cannot change', OLD.status USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.created_by_user_id, NEW.created_at) IS DISTINCT FROM (OLD.tenant_id, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a task keeps its institute and creator' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER tasks_guard BEFORE UPDATE OR DELETE ON tasks FOR EACH ROW EXECUTE FUNCTION tasks_guard();
--> statement-breakpoint
CREATE FUNCTION task_attachments_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'task attachments are never changed or deleted' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER task_attachments_guard BEFORE UPDATE OR DELETE ON task_attachments FOR EACH ROW EXECUTE FUNCTION task_attachments_guard();
