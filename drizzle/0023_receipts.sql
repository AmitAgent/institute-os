-- Phase 18A.1 (ADR-0021): one receipt per payment, numbered RCPT-000001 per institute, with one line per allocation.
-- Receipts and lines are frozen. Two deferred constraint triggers make the database refuse to commit a payment without
-- its receipt, or an allocation without its receipt line. Existing payments and allocations are backfilled here, in
-- order of recording (issued_by_user_id NULL marks a backfilled receipt).
-- Down path (not run automatically): drizzle/down/0023_receipts.down.sql
CREATE TABLE "receipt_counters" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"last_number" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_counters_not_negative" CHECK ("receipt_counters"."last_number" >= 0)
);
--> statement-breakpoint
CREATE TABLE "receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"allocation_id" uuid NOT NULL,
	"amount_paise" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_lines_allocation_key" UNIQUE("tenant_id","allocation_id")
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"receipt_number" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"issued_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "receipts_tenant_id_payment_key" UNIQUE("tenant_id","id","payment_id"),
	CONSTRAINT "receipts_payment_key" UNIQUE("tenant_id","payment_id"),
	CONSTRAINT "receipts_number_key" UNIQUE("tenant_id","receipt_number"),
	CONSTRAINT "receipts_number_length" CHECK (char_length("receipts"."receipt_number") BETWEEN 1 AND 40),
	CONSTRAINT "receipts_amount_valid" CHECK ("receipts"."amount_paise" > 0)
);
--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_tenant_id_payment_amount_key" UNIQUE("tenant_id","id","payment_id","amount_paise");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_amount_branch_key" UNIQUE("tenant_id","id","amount_paise","branch_id");--> statement-breakpoint
ALTER TABLE "receipt_counters" ADD CONSTRAINT "receipt_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_receipt_fk" FOREIGN KEY ("tenant_id","receipt_id","payment_id") REFERENCES "public"."receipts"("tenant_id","id","payment_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_allocation_fk" FOREIGN KEY ("tenant_id","allocation_id","payment_id","amount_paise") REFERENCES "public"."payment_allocations"("tenant_id","id","payment_id","amount_paise") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_payment_fk" FOREIGN KEY ("tenant_id","payment_id","amount_paise","branch_id") REFERENCES "public"."payments"("tenant_id","id","amount_paise","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "receipt_lines_receipt_idx" ON "receipt_lines" USING btree ("tenant_id","receipt_id");--> statement-breakpoint
CREATE INDEX "receipts_tenant_branch_idx" ON "receipts" USING btree ("tenant_id","branch_id");
--> statement-breakpoint
INSERT INTO receipts (tenant_id, payment_id, branch_id, receipt_number, amount_paise, created_at)
SELECT p.tenant_id, p.id, p.branch_id,
       'RCPT-' || lpad((row_number() OVER (PARTITION BY p.tenant_id ORDER BY p.created_at, p.id))::text, 6, '0'),
       p.amount_paise, p.created_at
FROM payments p;
--> statement-breakpoint
INSERT INTO receipt_counters (tenant_id, last_number)
SELECT tenant_id, count(*) FROM receipts GROUP BY tenant_id;
--> statement-breakpoint
INSERT INTO receipt_lines (tenant_id, receipt_id, payment_id, allocation_id, amount_paise, created_at)
SELECT a.tenant_id, r.id, a.payment_id, a.id, a.amount_paise, a.created_at
FROM payment_allocations a JOIN receipts r ON r.tenant_id = a.tenant_id AND r.payment_id = a.payment_id;
--> statement-breakpoint
CREATE TRIGGER receipts_no_update BEFORE UPDATE ON receipts FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE TRIGGER receipts_no_delete BEFORE DELETE ON receipts FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE TRIGGER receipt_lines_no_update BEFORE UPDATE ON receipt_lines FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE TRIGGER receipt_lines_no_delete BEFORE DELETE ON receipt_lines FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE TRIGGER receipt_counters_set_updated_at BEFORE UPDATE ON receipt_counters FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION payments_have_receipt() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM receipts r WHERE r.tenant_id = NEW.tenant_id AND r.payment_id = NEW.id) THEN
    RAISE EXCEPTION 'every payment is committed with its receipt'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payments_have_receipt';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER payments_have_receipt AFTER INSERT ON payments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payments_have_receipt();
--> statement-breakpoint
CREATE FUNCTION payment_allocations_have_receipt_line() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM receipt_lines l WHERE l.tenant_id = NEW.tenant_id AND l.allocation_id = NEW.id) THEN
    RAISE EXCEPTION 'every allocation is committed with its receipt line'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_allocations_have_receipt_line';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER payment_allocations_have_receipt_line AFTER INSERT ON payment_allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payment_allocations_have_receipt_line();
