CREATE TABLE "permission_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"permission_id" uuid NOT NULL,
	"resource_type" text,
	"resource_id" uuid,
	"task_id" uuid,
	"reason" text NOT NULL,
	"starts_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"granted_by_user_id" uuid NOT NULL,
	"revoked_at" timestamp (3) with time zone,
	"revoked_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "permission_grants_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "permission_grants_resource_valid" CHECK (("permission_grants"."resource_type" IS NULL) = ("permission_grants"."resource_id" IS NULL) AND ("permission_grants"."resource_type" IS NULL OR "permission_grants"."resource_type" IN ('student', 'guardian', 'payment', 'fee_invoice', 'fee_structure'))),
	CONSTRAINT "permission_grants_reason_valid" CHECK (char_length(btrim("permission_grants"."reason")) BETWEEN 1 AND 300),
	CONSTRAINT "permission_grants_window_valid" CHECK ("permission_grants"."expires_at" > "permission_grants"."starts_at" AND "permission_grants"."expires_at" <= "permission_grants"."starts_at" + interval '30 days'),
	CONSTRAINT "permission_grants_revoked_valid" CHECK (("permission_grants"."revoked_at" IS NULL) = ("permission_grants"."revoked_by_user_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."permissions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "public"."tenant_memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_task_fk" FOREIGN KEY ("tenant_id","task_id") REFERENCES "public"."tasks"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "permission_grants_live_idx" ON "permission_grants" USING btree ("tenant_id","membership_id","expires_at") WHERE "permission_grants"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "permission_grants_task_idx" ON "permission_grants" USING btree ("tenant_id","task_id");--> statement-breakpoint
CREATE FUNCTION permission_grants_guard() RETURNS trigger AS $$
BEGIN
  -- Grants are evidence of who was given what (Phase 27A.2): never deleted; the only change is revoking a live one once.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'permission grants are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revoked_at IS NOT NULL
    OR NEW.revoked_at IS NULL
    OR (NEW.tenant_id, NEW.membership_id, NEW.permission_id, NEW.resource_type, NEW.resource_id, NEW.task_id, NEW.reason,
        NEW.starts_at, NEW.expires_at, NEW.granted_by_user_id, NEW.created_at)
      IS DISTINCT FROM (OLD.tenant_id, OLD.membership_id, OLD.permission_id, OLD.resource_type, OLD.resource_id, OLD.task_id,
        OLD.reason, OLD.starts_at, OLD.expires_at, OLD.granted_by_user_id, OLD.created_at)
  THEN
    RAISE EXCEPTION 'a permission grant can only be revoked, once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER permission_grants_guard BEFORE UPDATE OR DELETE ON permission_grants FOR EACH ROW EXECUTE FUNCTION permission_grants_guard();
