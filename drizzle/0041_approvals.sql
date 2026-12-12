CREATE TABLE "approval_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"action" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"approver_permission" text DEFAULT 'approvals.decide' NOT NULL,
	"allow_self_approval" boolean DEFAULT false NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_policies_action_key" UNIQUE("tenant_id","action"),
	CONSTRAINT "approval_policies_action_valid" CHECK ("approval_policies"."action" IN ('fee_structure.update')),
	CONSTRAINT "approval_policies_approver_valid" CHECK ("approval_policies"."approver_permission" ~ '^[a-z_]+\.[a-z_.]+$')
);
--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"action" text NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"branch_id" uuid,
	"proposed" jsonb NOT NULL,
	"previous" jsonb NOT NULL,
	"reason" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"decided_by_user_id" uuid,
	"decided_at" timestamp (3) with time zone,
	"decision_note" text,
	"self_approved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "approval_requests_action_valid" CHECK ("approval_requests"."action" IN ('fee_structure.update')),
	CONSTRAINT "approval_requests_status_valid" CHECK ("approval_requests"."status" IN ('pending', 'approved', 'rejected', 'cancelled')),
	CONSTRAINT "approval_requests_decided_valid" CHECK (("approval_requests"."status" = 'pending') = ("approval_requests"."decided_at" IS NULL) AND ("approval_requests"."status" IN ('approved', 'rejected')) = ("approval_requests"."decided_by_user_id" IS NOT NULL)),
	CONSTRAINT "approval_requests_not_self" CHECK ("approval_requests"."decided_by_user_id" IS NULL OR "approval_requests"."decided_by_user_id" <> "approval_requests"."requested_by_user_id" OR "approval_requests"."self_approved"),
	CONSTRAINT "approval_requests_notes_valid" CHECK (("approval_requests"."reason" IS NULL OR char_length("approval_requests"."reason") BETWEEN 1 AND 500) AND ("approval_requests"."decision_note" IS NULL OR char_length("approval_requests"."decision_note") BETWEEN 1 AND 500))
);
--> statement-breakpoint
ALTER TABLE "approval_policies" ADD CONSTRAINT "approval_policies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_policies" ADD CONSTRAINT "approval_policies_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "approval_requests_one_pending_key" ON "approval_requests" USING btree ("tenant_id","action","resource_id") WHERE "approval_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "approval_requests_status_idx" ON "approval_requests" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
CREATE FUNCTION approval_requests_guard() RETURNS trigger AS $$
BEGIN
  -- Approval requests are records of a decision (Phase 27B): never deleted, decided once, and what was asked never
  -- changes.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'approval requests are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'a % approval request cannot change', OLD.status USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.action, NEW.resource_type, NEW.resource_id, NEW.branch_id, NEW.proposed, NEW.previous, NEW.reason,
      NEW.requested_by_user_id, NEW.created_at)
    IS DISTINCT FROM (OLD.tenant_id, OLD.action, OLD.resource_type, OLD.resource_id, OLD.branch_id, OLD.proposed, OLD.previous,
      OLD.reason, OLD.requested_by_user_id, OLD.created_at)
  THEN
    RAISE EXCEPTION 'what an approval request asks for never changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER approval_requests_guard BEFORE UPDATE OR DELETE ON approval_requests FOR EACH ROW EXECUTE FUNCTION approval_requests_guard();
