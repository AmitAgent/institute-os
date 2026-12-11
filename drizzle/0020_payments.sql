-- Phase 17A.1 (ADR-0020): payments received, recorded once. A repeated submission with the same idempotency key finds
-- the stored row (unique key) instead of adding one. Rows are frozen; mistakes are undone by reversal rows (17B.1).
-- A trigger proves the payment's student is the student of its fee account.
-- Down path (not run automatically): drizzle/down/0020_payments.down.sql
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"fee_account_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"amount_paise" bigint NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"received_on" date NOT NULL,
	"note" text,
	"idempotency_key" text NOT NULL,
	"collected_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "payments_idempotency_key" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "payments_method_valid" CHECK ("payments"."method" IN ('cash', 'upi', 'bank_transfer')),
	CONSTRAINT "payments_reference_valid" CHECK (("payments"."reference" IS NULL OR (btrim("payments"."reference") <> '' AND char_length("payments"."reference") <= 100))
          AND ("payments"."method" = 'cash' OR "payments"."reference" IS NOT NULL)),
	CONSTRAINT "payments_amount_valid" CHECK ("payments"."amount_paise" > 0 AND "payments"."amount_paise" <= 1000000000),
	CONSTRAINT "payments_currency_valid" CHECK ("payments"."currency" IN ('INR')),
	CONSTRAINT "payments_note_length" CHECK ("payments"."note" IS NULL OR char_length("payments"."note") <= 500),
	CONSTRAINT "payments_idempotency_key_length" CHECK (char_length("payments"."idempotency_key") BETWEEN 8 AND 100)
);
--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_collected_by_user_id_users_id_fk" FOREIGN KEY ("collected_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_account_fk" FOREIGN KEY ("tenant_id","fee_account_id","branch_id") REFERENCES "public"."fee_accounts"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_tenant_branch_idx" ON "payments" USING btree ("tenant_id","branch_id");--> statement-breakpoint
CREATE INDEX "payments_tenant_student_idx" ON "payments" USING btree ("tenant_id","student_id");--> statement-breakpoint
CREATE INDEX "payments_tenant_account_idx" ON "payments" USING btree ("tenant_id","fee_account_id");
--> statement-breakpoint
CREATE TRIGGER payments_no_update BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE FUNCTION payments_student_matches_account() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM fee_accounts a
    JOIN student_enrollments e ON e.tenant_id = a.tenant_id AND e.id = a.enrollment_id
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.fee_account_id AND e.student_id = NEW.student_id
  ) THEN
    RAISE EXCEPTION 'a payment belongs to the student of its fee account'
      USING ERRCODE = 'check_violation',
      CONSTRAINT = 'payments_student_matches_account';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payments_student_matches_account BEFORE INSERT ON payments FOR EACH ROW EXECUTE FUNCTION payments_student_matches_account();
