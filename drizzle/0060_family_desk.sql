CREATE TABLE "enquiry_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"outcome" text,
	"note" text,
	"next_follow_up_on" date,
	"by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enquiry_activities_values_valid" CHECK ("enquiry_activities"."kind" IN ('call', 'whatsapp', 'visit', 'note')
        AND ("enquiry_activities"."outcome" IS NULL OR "enquiry_activities"."outcome" IN ('reached', 'no_answer', 'call_back', 'interested', 'not_interested', 'visited'))
        AND ("enquiry_activities"."note" IS NULL OR char_length("enquiry_activities"."note") BETWEEN 1 AND 1000)
        AND ("enquiry_activities"."outcome" IS NOT NULL OR "enquiry_activities"."note" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "enquiry_followups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"assigned_membership_id" uuid,
	"due_on" date,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enquiry_followups_enquiry_key" UNIQUE("tenant_id","enquiry_id")
);
--> statement-breakpoint
CREATE TABLE "family_request_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"from_family" boolean NOT NULL,
	"internal" boolean DEFAULT false NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "family_request_messages_values_valid" CHECK (char_length(btrim("family_request_messages"."body")) BETWEEN 1 AND 3000 AND NOT ("family_request_messages"."from_family" AND "family_request_messages"."internal"))
);
--> statement-breakpoint
CREATE TABLE "family_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"student_id" uuid,
	"branch_id" uuid,
	"kind" text NOT NULL,
	"category" text NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"from_portal" boolean NOT NULL,
	"assigned_membership_id" uuid,
	"due_at" timestamp (3) with time zone NOT NULL,
	"resolution" text,
	"resolved_at" timestamp (3) with time zone,
	"resolved_by_user_id" uuid,
	"raised_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "family_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "family_requests_values_valid" CHECK ("family_requests"."kind" IN ('complaint', 'query', 'meeting')
        AND "family_requests"."category" IN ('academics', 'fees', 'transport', 'staff', 'facilities', 'other')
        AND "family_requests"."priority" IN ('low', 'normal', 'high', 'urgent')
        AND "family_requests"."status" IN ('open', 'in_progress', 'resolved', 'closed')
        AND char_length(btrim("family_requests"."subject")) BETWEEN 3 AND 150
        AND char_length(btrim("family_requests"."body")) BETWEEN 3 AND 3000
        AND ("family_requests"."status" IN ('resolved', 'closed')) = ("family_requests"."resolved_at" IS NOT NULL)
        AND (("family_requests"."resolved_at" IS NULL) = ("family_requests"."resolved_by_user_id" IS NULL))
        AND (("family_requests"."resolved_at" IS NULL) = ("family_requests"."resolution" IS NULL))
        AND ("family_requests"."resolution" IS NULL OR char_length("family_requests"."resolution") BETWEEN 3 AND 2000))
);
--> statement-breakpoint
CREATE TABLE "public_announcements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"published_at" timestamp (3) with time zone,
	"published_by_user_id" uuid,
	"expires_on" date,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_announcements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "public_announcements_values_valid" CHECK (char_length(btrim("public_announcements"."title")) BETWEEN 3 AND 150
        AND char_length(btrim("public_announcements"."body")) BETWEEN 3 AND 3000
        AND "public_announcements"."status" IN ('draft', 'published', 'archived')
        AND ("public_announcements"."status" <> 'draft' OR "public_announcements"."published_at" IS NULL)
        AND ("public_announcements"."status" <> 'published' OR "public_announcements"."published_at" IS NOT NULL)
        AND (("public_announcements"."published_at" IS NULL) = ("public_announcements"."published_by_user_id" IS NULL)))
);
--> statement-breakpoint
ALTER TABLE "enquiry_activities" ADD CONSTRAINT "enquiry_activities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_activities" ADD CONSTRAINT "enquiry_activities_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_activities" ADD CONSTRAINT "enquiry_activities_enquiry_fk" FOREIGN KEY ("tenant_id","enquiry_id") REFERENCES "public"."admission_enquiries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_followups" ADD CONSTRAINT "enquiry_followups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_followups" ADD CONSTRAINT "enquiry_followups_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_followups" ADD CONSTRAINT "enquiry_followups_enquiry_fk" FOREIGN KEY ("tenant_id","enquiry_id") REFERENCES "public"."admission_enquiries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_followups" ADD CONSTRAINT "enquiry_followups_member_fk" FOREIGN KEY ("tenant_id","assigned_membership_id") REFERENCES "public"."tenant_memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_request_messages" ADD CONSTRAINT "family_request_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_request_messages" ADD CONSTRAINT "family_request_messages_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_request_messages" ADD CONSTRAINT "family_request_messages_request_fk" FOREIGN KEY ("tenant_id","request_id") REFERENCES "public"."family_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_requests" ADD CONSTRAINT "family_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_requests" ADD CONSTRAINT "family_requests_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_requests" ADD CONSTRAINT "family_requests_raised_by_user_id_users_id_fk" FOREIGN KEY ("raised_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_requests" ADD CONSTRAINT "family_requests_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_requests" ADD CONSTRAINT "family_requests_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_requests" ADD CONSTRAINT "family_requests_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_requests" ADD CONSTRAINT "family_requests_member_fk" FOREIGN KEY ("tenant_id","assigned_membership_id") REFERENCES "public"."tenant_memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_announcements" ADD CONSTRAINT "public_announcements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_announcements" ADD CONSTRAINT "public_announcements_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_announcements" ADD CONSTRAINT "public_announcements_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "enquiry_activities_enquiry_idx" ON "enquiry_activities" USING btree ("tenant_id","enquiry_id","created_at");--> statement-breakpoint
CREATE INDEX "enquiry_followups_due_idx" ON "enquiry_followups" USING btree ("tenant_id","due_on");--> statement-breakpoint
CREATE INDEX "family_request_messages_request_idx" ON "family_request_messages" USING btree ("tenant_id","request_id","created_at");--> statement-breakpoint
CREATE INDEX "family_requests_guardian_idx" ON "family_requests" USING btree ("tenant_id","guardian_id","created_at");--> statement-breakpoint
CREATE INDEX "family_requests_status_idx" ON "family_requests" USING btree ("tenant_id","status","due_at");--> statement-breakpoint
CREATE INDEX "public_announcements_status_idx" ON "public_announcements" USING btree ("tenant_id","status","published_at");--> statement-breakpoint
-- Hand-written (Phase 46, ADR-0053): history rows never change; nothing here is deleted; a published announcement's
-- text never changes (archive it and write a new one).
CREATE FUNCTION family_desk_history_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are history and never change', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER enquiry_activities_frozen BEFORE UPDATE OR DELETE ON enquiry_activities
  FOR EACH ROW EXECUTE FUNCTION family_desk_history_frozen();
--> statement-breakpoint
CREATE TRIGGER family_request_messages_frozen BEFORE UPDATE OR DELETE ON family_request_messages
  FOR EACH ROW EXECUTE FUNCTION family_desk_history_frozen();
--> statement-breakpoint
CREATE FUNCTION family_desk_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_no_delete';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER family_requests_no_delete BEFORE DELETE ON family_requests
  FOR EACH ROW EXECUTE FUNCTION family_desk_no_delete();
--> statement-breakpoint
CREATE TRIGGER enquiry_followups_no_delete BEFORE DELETE ON enquiry_followups
  FOR EACH ROW EXECUTE FUNCTION family_desk_no_delete();
--> statement-breakpoint
CREATE TRIGGER public_announcements_no_delete BEFORE DELETE ON public_announcements
  FOR EACH ROW EXECUTE FUNCTION family_desk_no_delete();
--> statement-breakpoint
CREATE FUNCTION family_requests_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.tenant_id, NEW.guardian_id, NEW.student_id, NEW.branch_id, NEW.kind, NEW.subject, NEW.body, NEW.from_portal,
      NEW.raised_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.guardian_id, OLD.student_id, OLD.branch_id, OLD.kind, OLD.subject, OLD.body, OLD.from_portal,
      OLD.raised_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a family asked never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'family_requests_frozen';
  END IF;
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'a closed request never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'family_requests_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER family_requests_guard BEFORE UPDATE ON family_requests
  FOR EACH ROW EXECUTE FUNCTION family_requests_guard();
--> statement-breakpoint
CREATE TRIGGER family_requests_set_updated_at BEFORE UPDATE ON family_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER enquiry_followups_set_updated_at BEFORE UPDATE ON enquiry_followups
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION public_announcements_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'draft' AND (NEW.title, NEW.body, NEW.published_at, NEW.published_by_user_id)
       IS DISTINCT FROM (OLD.title, OLD.body, OLD.published_at, OLD.published_by_user_id) THEN
    RAISE EXCEPTION 'a published announcement''s text never changes: archive it and write a new one'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'public_announcements_frozen';
  END IF;
  IF OLD.status = 'archived' AND NEW.status <> 'archived' THEN
    RAISE EXCEPTION 'an archived announcement stays archived'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'public_announcements_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER public_announcements_guard BEFORE UPDATE ON public_announcements
  FOR EACH ROW EXECUTE FUNCTION public_announcements_guard();
--> statement-breakpoint
CREATE TRIGGER public_announcements_set_updated_at BEFORE UPDATE ON public_announcements
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
