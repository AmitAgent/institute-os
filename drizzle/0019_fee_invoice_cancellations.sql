-- Phase 16B (ADR-0019): cancelling an invoice by a reversal row, and re-billing a cancelled month as a new revision.
-- Invoices and items stay frozen (0018). A cancellation is a new row in fee_invoice_cancellations, at most one per invoice,
-- and is itself frozen. A month may hold several invoices only as revisions 0, 1, 2 ...; a trigger refuses a new one while
-- an earlier one is still live (not cancelled), so a month always has at most one live invoice.
-- Down path (not run automatically): drizzle/down/0019_fee_invoice_cancellations.down.sql
CREATE TABLE "fee_invoice_cancellations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"cancelled_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_invoice_cancellations_invoice_key" UNIQUE("tenant_id","invoice_id"),
	CONSTRAINT "fee_invoice_cancellations_reason_valid" CHECK (btrim("fee_invoice_cancellations"."reason") <> '' AND char_length("fee_invoice_cancellations"."reason") <= 500)
);
--> statement-breakpoint
ALTER TABLE "fee_invoice_items" DROP CONSTRAINT "fee_invoice_items_account_period_head_key";--> statement-breakpoint
ALTER TABLE "fee_invoices" DROP CONSTRAINT "fee_invoices_account_period_key";--> statement-breakpoint
ALTER TABLE "fee_invoices" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_invoice_cancellations" ADD CONSTRAINT "fee_invoice_cancellations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_invoice_cancellations" ADD CONSTRAINT "fee_invoice_cancellations_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_invoice_cancellations" ADD CONSTRAINT "fee_invoice_cancellations_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."fee_invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_invoice_items" ADD CONSTRAINT "fee_invoice_items_invoice_head_key" UNIQUE("tenant_id","invoice_id","fee_head_id");--> statement-breakpoint
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_account_period_revision_key" UNIQUE("tenant_id","fee_account_id","period_month","revision");--> statement-breakpoint
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_revision_valid" CHECK ("fee_invoices"."revision" >= 0);
--> statement-breakpoint
CREATE FUNCTION finance_record_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'financial records never change and are never deleted; add a reversal instead'
    USING ERRCODE = 'check_violation',
    CONSTRAINT = TG_TABLE_NAME || '_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_invoice_cancellations_no_update BEFORE UPDATE ON fee_invoice_cancellations FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE TRIGGER fee_invoice_cancellations_no_delete BEFORE DELETE ON fee_invoice_cancellations FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE FUNCTION fee_invoices_one_live_per_month() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM fee_invoices i
    WHERE i.tenant_id = NEW.tenant_id
      AND i.fee_account_id = NEW.fee_account_id
      AND i.period_month = NEW.period_month
      AND NOT EXISTS (
        SELECT 1 FROM fee_invoice_cancellations c
        WHERE c.tenant_id = i.tenant_id AND c.invoice_id = i.id
      )
  ) THEN
    RAISE EXCEPTION 'this account already has a live invoice for that month'
      USING ERRCODE = 'unique_violation',
      CONSTRAINT = 'fee_invoices_one_live_per_month';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_invoices_one_live_per_month BEFORE INSERT ON fee_invoices FOR EACH ROW EXECUTE FUNCTION fee_invoices_one_live_per_month();
