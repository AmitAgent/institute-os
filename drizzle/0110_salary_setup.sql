CREATE TABLE "salary_setup_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"setup_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "salary_setup_items_values_valid" CHECK ("salary_setup_items"."kind" IN ('allowance', 'deduction')
        AND btrim("salary_setup_items"."name") = "salary_setup_items"."name" AND char_length("salary_setup_items"."name") BETWEEN 1 AND 60
        AND "salary_setup_items"."amount_paise" > 0 AND "salary_setup_items"."amount_paise" <= 1000000000 AND "salary_setup_items"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "salary_setups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"revision" integer NOT NULL,
	"monthly_paise" bigint NOT NULL,
	"pay_day" integer NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salary_setups_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "salary_setups_revision_key" UNIQUE("tenant_id","staff_id","effective_from","revision"),
	CONSTRAINT "salary_setups_values_valid" CHECK ("salary_setups"."monthly_paise" > 0 AND "salary_setups"."monthly_paise" <= 1000000000
        AND "salary_setups"."pay_day" BETWEEN 1 AND 28 AND "salary_setups"."revision" >= 1
        AND extract(day from "salary_setups"."effective_from") = 1 AND "salary_setups"."effective_from" >= DATE '2000-01-01')
);
--> statement-breakpoint
ALTER TABLE "salary_setup_items" ADD CONSTRAINT "salary_setup_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_setup_items" ADD CONSTRAINT "salary_setup_items_setup_fk" FOREIGN KEY ("tenant_id","setup_id") REFERENCES "public"."salary_setups"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_setups" ADD CONSTRAINT "salary_setups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_setups" ADD CONSTRAINT "salary_setups_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_setups" ADD CONSTRAINT "salary_setups_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "salary_setup_items_setup_idx" ON "salary_setup_items" USING btree ("tenant_id","setup_id");--> statement-breakpoint
CREATE FUNCTION salary_rows_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'a salary is history: save a new one instead'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'salary_rows_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER salary_setups_no_change BEFORE UPDATE OR DELETE ON salary_setups FOR EACH ROW EXECUTE FUNCTION salary_rows_frozen();
--> statement-breakpoint
CREATE TRIGGER salary_setup_items_no_change BEFORE UPDATE OR DELETE ON salary_setup_items FOR EACH ROW EXECUTE FUNCTION salary_rows_frozen();
--> statement-breakpoint
ALTER TABLE salary_setups ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON salary_setups USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE salary_setup_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON salary_setup_items USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
-- The accountant role of institutes that already exist gets the two permissions once (owner's decision, ADR-0109): the
-- sync after a migration adds new permissions to the owner only. No other role is touched.
INSERT INTO permissions (key, module, description) VALUES
  ('salary.read', 'salary', 'See what the staff of your branches earn: salaries, advances and payments.'),
  ('salary.manage', 'salary', 'Set salaries, give advances and pay salaries in your branches. Never set your own salary.')
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
WITH added AS (
  INSERT INTO role_permissions (tenant_id, role_id, permission_id)
  SELECT r.tenant_id, r.id, p.id FROM roles r CROSS JOIN permissions p
  WHERE r.key = 'accountant' AND r.template_key = 'accountant' AND p.key IN ('salary.read', 'salary.manage')
  ON CONFLICT DO NOTHING
  RETURNING tenant_id, role_id
)
INSERT INTO audit_logs (tenant_id, source, action, resource_type, resource_id, new_values)
SELECT DISTINCT tenant_id, 'script', 'role.permissions_added', 'role', role_id::text, '{"added": ["salary.read", "salary.manage"]}'::jsonb FROM added;
