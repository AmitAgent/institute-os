-- Removes the Institute OS maintenance recharge (Phase 57.1, ADR-0062 amendment) and puts back the Phase 57 monthly bill table
-- (empty). DATA LOSS: every recharge. Run by hand, then delete the 0072 row from drizzle.__drizzle_migrations.
DROP TABLE maintenance_recharges;
DROP FUNCTION maintenance_recharges_guard();
CREATE TABLE "maintenance_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"period_month" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text DEFAULT 'due' NOT NULL,
	"paid_on" date,
	"reference" text,
	"note" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_charges_tenant_month_key" UNIQUE("tenant_id","period_month"),
	CONSTRAINT "maintenance_charges_month_valid" CHECK ("maintenance_charges"."period_month" = date_trunc('month', "maintenance_charges"."period_month")::date),
	CONSTRAINT "maintenance_charges_amount_valid" CHECK ("maintenance_charges"."amount_paise" > 0 AND "maintenance_charges"."amount_paise" <= 10000000),
	CONSTRAINT "maintenance_charges_status_valid" CHECK ("maintenance_charges"."status" IN ('due', 'paid', 'waived')),
	CONSTRAINT "maintenance_charges_paid_valid" CHECK (("maintenance_charges"."status" = 'paid') = ("maintenance_charges"."paid_on" IS NOT NULL AND "maintenance_charges"."reference" IS NOT NULL AND btrim("maintenance_charges"."reference") <> '')),
	CONSTRAINT "maintenance_charges_waived_valid" CHECK ("maintenance_charges"."status" <> 'waived' OR ("maintenance_charges"."note" IS NOT NULL AND btrim("maintenance_charges"."note") <> '')),
	CONSTRAINT "maintenance_charges_text_valid" CHECK (coalesce(char_length("maintenance_charges"."reference"), 0) <= 100 AND coalesce(char_length("maintenance_charges"."note"), 0) <= 300)
);
ALTER TABLE "maintenance_charges" ADD CONSTRAINT "maintenance_charges_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
CREATE TRIGGER maintenance_charges_set_updated_at BEFORE UPDATE ON maintenance_charges FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- Maintenance history is kept: a month can change status (due -> paid or waived, or a correction) but is never deleted.
CREATE FUNCTION maintenance_charges_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'maintenance charges are kept; change the status instead of deleting';
END;
$$;
CREATE TRIGGER maintenance_charges_no_delete BEFORE DELETE ON maintenance_charges FOR EACH ROW EXECUTE FUNCTION maintenance_charges_no_delete();
