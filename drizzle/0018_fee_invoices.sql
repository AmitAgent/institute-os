ALTER TABLE "fee_accounts" ADD CONSTRAINT "fee_accounts_tenant_id_branch_key" UNIQUE("tenant_id","id","branch_id");--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_tenant_id_head_key" UNIQUE("tenant_id","id","fee_head_id");--> statement-breakpoint
CREATE TABLE "fee_invoice_counters" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"last_number" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_invoice_counters_not_negative" CHECK ("fee_invoice_counters"."last_number" >= 0)
);
--> statement-breakpoint
CREATE TABLE "fee_invoice_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"fee_account_id" uuid NOT NULL,
	"period_month" date NOT NULL,
	"fee_head_id" uuid NOT NULL,
	"fee_structure_id" uuid NOT NULL,
	"description" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"due_on" date NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_invoice_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_invoice_items_account_period_head_key" UNIQUE("tenant_id","fee_account_id","period_month","fee_head_id"),
	CONSTRAINT "fee_invoice_items_amount_valid" CHECK ("fee_invoice_items"."amount_paise" > 0 AND "fee_invoice_items"."amount_paise" <= 1000000000),
	CONSTRAINT "fee_invoice_items_description_length" CHECK (char_length("fee_invoice_items"."description") BETWEEN 1 AND 100),
	CONSTRAINT "fee_invoice_items_due_after_period" CHECK ("fee_invoice_items"."due_on" >= "fee_invoice_items"."period_month")
);
--> statement-breakpoint
CREATE TABLE "fee_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"fee_account_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"invoice_number" text NOT NULL,
	"period_month" date NOT NULL,
	"due_on" date NOT NULL,
	"issued_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_invoices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_invoices_tenant_id_account_period_key" UNIQUE("tenant_id","id","fee_account_id","period_month"),
	CONSTRAINT "fee_invoices_number_key" UNIQUE("tenant_id","invoice_number"),
	CONSTRAINT "fee_invoices_account_period_key" UNIQUE("tenant_id","fee_account_id","period_month"),
	CONSTRAINT "fee_invoices_period_is_month" CHECK (extract(day from "fee_invoices"."period_month") = 1),
	CONSTRAINT "fee_invoices_due_after_period" CHECK ("fee_invoices"."due_on" >= "fee_invoices"."period_month"),
	CONSTRAINT "fee_invoices_number_length" CHECK (char_length("fee_invoices"."invoice_number") BETWEEN 1 AND 40)
);
--> statement-breakpoint
ALTER TABLE "fee_invoice_counters" ADD CONSTRAINT "fee_invoice_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_invoice_items" ADD CONSTRAINT "fee_invoice_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_invoice_items" ADD CONSTRAINT "fee_invoice_items_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id","fee_account_id","period_month") REFERENCES "public"."fee_invoices"("tenant_id","id","fee_account_id","period_month") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_invoice_items" ADD CONSTRAINT "fee_invoice_items_structure_fk" FOREIGN KEY ("tenant_id","fee_structure_id","fee_head_id") REFERENCES "public"."fee_structures"("tenant_id","id","fee_head_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_account_fk" FOREIGN KEY ("tenant_id","fee_account_id","branch_id") REFERENCES "public"."fee_accounts"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fee_invoice_items_invoice_idx" ON "fee_invoice_items" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
CREATE INDEX "fee_invoice_items_structure_idx" ON "fee_invoice_items" USING btree ("tenant_id","fee_account_id","fee_structure_id");--> statement-breakpoint
CREATE INDEX "fee_invoices_tenant_branch_idx" ON "fee_invoices" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
CREATE FUNCTION fee_invoices_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'invoices never change and are never deleted; cancel by reversal'
    USING ERRCODE = 'check_violation',
    CONSTRAINT = 'fee_invoices_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_invoices_no_update BEFORE UPDATE ON fee_invoices FOR EACH ROW EXECUTE FUNCTION fee_invoices_frozen();
--> statement-breakpoint
CREATE TRIGGER fee_invoices_no_delete BEFORE DELETE ON fee_invoices FOR EACH ROW EXECUTE FUNCTION fee_invoices_frozen();
--> statement-breakpoint
CREATE TRIGGER fee_invoice_items_no_update BEFORE UPDATE ON fee_invoice_items FOR EACH ROW EXECUTE FUNCTION fee_invoices_frozen();
--> statement-breakpoint
CREATE TRIGGER fee_invoice_items_no_delete BEFORE DELETE ON fee_invoice_items FOR EACH ROW EXECUTE FUNCTION fee_invoices_frozen();
--> statement-breakpoint
CREATE TRIGGER fee_invoice_counters_set_updated_at BEFORE UPDATE ON fee_invoice_counters FOR EACH ROW EXECUTE FUNCTION set_updated_at();
