-- Phase 17A.2 (ADR-0020): allocating payments to invoices. The database keeps the money consistent on its own: a
-- BEFORE INSERT trigger locks the payment, then the invoice (the same order the service uses), and refuses an
-- allocation that takes more than is left of the payment or more than is owed on the invoice, one to a cancelled
-- invoice or another student's invoice. Cancelling an invoice that live allocations cover is refused the same way.
-- "Live" and "reversed" are two small functions that 0022 (reversals) replaces; until then nothing is reversed.
-- Down path (not run automatically): drizzle/down/0021_payment_allocations.down.sql
CREATE TABLE "payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"fee_account_id" uuid NOT NULL,
	"period_month" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"idempotency_key" text NOT NULL,
	"allocated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_allocations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "payment_allocations_tenant_id_payment_key" UNIQUE("tenant_id","id","payment_id"),
	CONSTRAINT "payment_allocations_request_invoice_key" UNIQUE("tenant_id","idempotency_key","invoice_id"),
	CONSTRAINT "payment_allocations_amount_valid" CHECK ("payment_allocations"."amount_paise" > 0 AND "payment_allocations"."amount_paise" <= 1000000000),
	CONSTRAINT "payment_allocations_idempotency_key_length" CHECK (char_length("payment_allocations"."idempotency_key") BETWEEN 8 AND 100)
);
--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_allocated_by_user_id_users_id_fk" FOREIGN KEY ("allocated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_fk" FOREIGN KEY ("tenant_id","payment_id") REFERENCES "public"."payments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id","fee_account_id","period_month") REFERENCES "public"."fee_invoices"("tenant_id","id","fee_account_id","period_month") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_allocations_payment_idx" ON "payment_allocations" USING btree ("tenant_id","payment_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_invoice_idx" ON "payment_allocations" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_account_idx" ON "payment_allocations" USING btree ("tenant_id","fee_account_id");
--> statement-breakpoint
CREATE TRIGGER payment_allocations_no_update BEFORE UPDATE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE TRIGGER payment_allocations_no_delete BEFORE DELETE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE FUNCTION payment_allocation_is_live(p_tenant uuid, p_allocation uuid) RETURNS boolean AS $$
BEGIN
  RETURN true;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE FUNCTION payment_is_reversed(p_tenant uuid, p_payment uuid) RETURNS boolean AS $$
BEGIN
  RETURN false;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE FUNCTION payment_allocations_within_limits() RETURNS trigger AS $$
DECLARE
  paid bigint;
  payment_student uuid;
  invoice_student uuid;
  invoice_total bigint;
  used bigint;
BEGIN
  SELECT p.amount_paise, p.student_id INTO paid, payment_student
    FROM payments p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.payment_id FOR UPDATE;
  PERFORM 1 FROM fee_invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id FOR UPDATE;
  IF paid IS NULL THEN
    RETURN NEW; -- the foreign key refuses it
  END IF;
  IF payment_is_reversed(NEW.tenant_id, NEW.payment_id) THEN
    RAISE EXCEPTION 'a reversed payment cannot be allocated'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_allocations_payment_live';
  END IF;
  IF EXISTS (SELECT 1 FROM fee_invoice_cancellations c WHERE c.tenant_id = NEW.tenant_id AND c.invoice_id = NEW.invoice_id) THEN
    RAISE EXCEPTION 'a cancelled invoice cannot be paid'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_allocations_invoice_live';
  END IF;
  SELECT e.student_id INTO invoice_student
    FROM fee_accounts a JOIN student_enrollments e ON e.tenant_id = a.tenant_id AND e.id = a.enrollment_id
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.fee_account_id;
  IF invoice_student IS DISTINCT FROM payment_student THEN
    RAISE EXCEPTION 'a payment can only be allocated to its own student''s invoices'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_allocations_same_student';
  END IF;
  SELECT coalesce(sum(x.amount_paise), 0) INTO used FROM payment_allocations x
    WHERE x.tenant_id = NEW.tenant_id AND x.payment_id = NEW.payment_id AND payment_allocation_is_live(x.tenant_id, x.id);
  IF used + NEW.amount_paise > paid THEN
    RAISE EXCEPTION 'allocations cannot exceed the amount paid'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_allocations_within_payment';
  END IF;
  SELECT coalesce(sum(it.amount_paise), 0) INTO invoice_total FROM fee_invoice_items it
    WHERE it.tenant_id = NEW.tenant_id AND it.invoice_id = NEW.invoice_id;
  SELECT coalesce(sum(x.amount_paise), 0) INTO used FROM payment_allocations x
    WHERE x.tenant_id = NEW.tenant_id AND x.invoice_id = NEW.invoice_id AND payment_allocation_is_live(x.tenant_id, x.id);
  IF used + NEW.amount_paise > invoice_total THEN
    RAISE EXCEPTION 'allocations cannot exceed what the invoice still owes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_allocations_within_invoice';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payment_allocations_within_limits BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION payment_allocations_within_limits();
--> statement-breakpoint
CREATE FUNCTION fee_invoice_cancellations_unallocated() RETURNS trigger AS $$
BEGIN
  PERFORM 1 FROM fee_invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM payment_allocations x
    WHERE x.tenant_id = NEW.tenant_id AND x.invoice_id = NEW.invoice_id AND payment_allocation_is_live(x.tenant_id, x.id)
  ) THEN
    RAISE EXCEPTION 'reverse the payment allocations on this invoice before cancelling it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_invoice_cancellations_unallocated';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_invoice_cancellations_unallocated BEFORE INSERT ON fee_invoice_cancellations FOR EACH ROW EXECUTE FUNCTION fee_invoice_cancellations_unallocated();
