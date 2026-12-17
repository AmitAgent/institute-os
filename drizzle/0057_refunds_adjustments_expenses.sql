CREATE TABLE "expense_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_categories_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "expense_categories_name_valid" CHECK (btrim("expense_categories"."name") = "expense_categories"."name" AND char_length("expense_categories"."name") BETWEEN 1 AND 60)
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"amount_paise" bigint NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"paid_on" date NOT NULL,
	"paid_by" text NOT NULL,
	"payee" text,
	"note" text,
	"bill_file_id" uuid,
	"idempotency_key" text NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp (3) with time zone,
	"voided_by_user_id" uuid,
	"void_reason" text,
	CONSTRAINT "expenses_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "expenses_idempotency_key" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "expenses_values_valid" CHECK ("expenses"."amount_paise" > 0 AND "expenses"."amount_paise" <= 1000000000
        AND "expenses"."method" IN ('cash', 'upi', 'bank_transfer', 'cheque')
        AND ("expenses"."method" = 'cash' OR "expenses"."reference" IS NOT NULL)
        AND ("expenses"."reference" IS NULL OR char_length("expenses"."reference") BETWEEN 1 AND 100)
        AND char_length(btrim("expenses"."paid_by")) BETWEEN 1 AND 100
        AND ("expenses"."payee" IS NULL OR char_length("expenses"."payee") BETWEEN 1 AND 100)
        AND ("expenses"."note" IS NULL OR char_length("expenses"."note") BETWEEN 1 AND 500)
        AND char_length("expenses"."idempotency_key") BETWEEN 8 AND 100
        AND (("expenses"."voided_at" IS NULL) = ("expenses"."voided_by_user_id" IS NULL))
        AND (("expenses"."voided_at" IS NULL) = ("expenses"."void_reason" IS NULL))
        AND ("expenses"."void_reason" IS NULL OR char_length("expenses"."void_reason") BETWEEN 3 AND 500))
);
--> statement-breakpoint
CREATE TABLE "fee_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"fee_account_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"reason" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"reversed_at" timestamp (3) with time zone,
	"reversed_by_user_id" uuid,
	"reversal_reason" text,
	CONSTRAINT "fee_adjustments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_adjustments_values_valid" CHECK ("fee_adjustments"."kind" IN ('write_off', 'correction')
        AND "fee_adjustments"."amount_paise" > 0 AND "fee_adjustments"."amount_paise" <= 1000000000
        AND char_length("fee_adjustments"."reason") BETWEEN 3 AND 500
        AND (("fee_adjustments"."reversed_at" IS NULL) = ("fee_adjustments"."reversed_by_user_id" IS NULL))
        AND (("fee_adjustments"."reversed_at" IS NULL) = ("fee_adjustments"."reversal_reason" IS NULL))
        AND ("fee_adjustments"."reversal_reason" IS NULL OR char_length("fee_adjustments"."reversal_reason") BETWEEN 3 AND 500))
);
--> statement-breakpoint
CREATE TABLE "fee_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"fee_account_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"amount_paise" bigint NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"paid_on" date NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"decided_by_user_id" uuid,
	"decided_at" timestamp (3) with time zone,
	"decision_note" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_refunds_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_refunds_values_valid" CHECK ("fee_refunds"."amount_paise" > 0 AND "fee_refunds"."amount_paise" <= 1000000000
        AND "fee_refunds"."method" IN ('cash', 'upi', 'bank_transfer', 'cheque')
        AND ("fee_refunds"."method" = 'cash' OR "fee_refunds"."reference" IS NOT NULL)
        AND ("fee_refunds"."reference" IS NULL OR char_length("fee_refunds"."reference") BETWEEN 1 AND 100)
        AND char_length("fee_refunds"."reason") BETWEEN 3 AND 500
        AND ("fee_refunds"."decision_note" IS NULL OR char_length("fee_refunds"."decision_note") BETWEEN 1 AND 500)),
	CONSTRAINT "fee_refunds_status_valid" CHECK ("fee_refunds"."status" IN ('requested', 'approved', 'rejected', 'cancelled')
        AND ("fee_refunds"."status" = 'requested') = ("fee_refunds"."decided_at" IS NULL)
        AND ("fee_refunds"."status" IN ('approved', 'rejected')) = ("fee_refunds"."decided_by_user_id" IS NOT NULL)),
	CONSTRAINT "fee_refunds_not_self" CHECK ("fee_refunds"."decided_by_user_id" IS NULL OR "fee_refunds"."decided_by_user_id" <> "fee_refunds"."requested_by_user_id")
);
--> statement-breakpoint
ALTER TABLE "stored_files" DROP CONSTRAINT "stored_files_purpose_valid";--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "balance_after_paise" bigint;--> statement-breakpoint
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_voided_by_user_id_users_id_fk" FOREIGN KEY ("voided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."expense_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_bill_fk" FOREIGN KEY ("tenant_id","bill_file_id") REFERENCES "public"."stored_files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_reversed_by_user_id_users_id_fk" FOREIGN KEY ("reversed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."fee_invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_adjustments" ADD CONSTRAINT "fee_adjustments_account_fk" FOREIGN KEY ("tenant_id","fee_account_id","branch_id") REFERENCES "public"."fee_accounts"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_payment_fk" FOREIGN KEY ("tenant_id","payment_id") REFERENCES "public"."payments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_account_fk" FOREIGN KEY ("tenant_id","fee_account_id","branch_id") REFERENCES "public"."fee_accounts"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "expense_categories_name_key" ON "expense_categories" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE INDEX "expenses_paid_on_idx" ON "expenses" USING btree ("tenant_id","paid_on");--> statement-breakpoint
CREATE INDEX "fee_adjustments_invoice_idx" ON "fee_adjustments" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
CREATE INDEX "fee_refunds_payment_idx" ON "fee_refunds" USING btree ("tenant_id","payment_id");--> statement-breakpoint
CREATE INDEX "fee_refunds_status_idx" ON "fee_refunds" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_purpose_valid" CHECK ("stored_files"."purpose" IN ('homework', 'resource', 'task', 'report_card', 'expense_bill'));--> statement-breakpoint
-- Phase 42 (ADR-0050). What a payment has given back (requested or approved refunds) and what an invoice no longer
-- asks for (live adjustments).
CREATE FUNCTION payment_refunds_held(p_tenant uuid, p_payment uuid) RETURNS bigint AS $$
  SELECT coalesce(sum(amount_paise), 0)::bigint FROM fee_refunds
   WHERE tenant_id = p_tenant AND payment_id = p_payment AND status IN ('requested', 'approved');
$$ LANGUAGE sql STABLE;--> statement-breakpoint
CREATE FUNCTION invoice_adjusted(p_tenant uuid, p_invoice uuid) RETURNS bigint AS $$
  SELECT coalesce(sum(amount_paise), 0)::bigint FROM fee_adjustments
   WHERE tenant_id = p_tenant AND invoice_id = p_invoice AND reversed_at IS NULL;
$$ LANGUAGE sql STABLE;--> statement-breakpoint
-- Allocations now stop at the payment less its refunds, and at the invoice less its adjustments.
CREATE OR REPLACE FUNCTION payment_allocations_within_limits() RETURNS trigger AS $$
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
  IF used + NEW.amount_paise > paid - payment_refunds_held(NEW.tenant_id, NEW.payment_id) THEN
    RAISE EXCEPTION 'allocations cannot exceed the amount paid'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_allocations_within_payment';
  END IF;
  SELECT coalesce(sum(it.amount_paise), 0) INTO invoice_total FROM fee_invoice_items it
    WHERE it.tenant_id = NEW.tenant_id AND it.invoice_id = NEW.invoice_id;
  SELECT coalesce(sum(x.amount_paise), 0) INTO used FROM payment_allocations x
    WHERE x.tenant_id = NEW.tenant_id AND x.invoice_id = NEW.invoice_id AND payment_allocation_is_live(x.tenant_id, x.id);
  IF used + NEW.amount_paise > invoice_total - invoice_adjusted(NEW.tenant_id, NEW.invoice_id) THEN
    RAISE EXCEPTION 'allocations cannot exceed what the invoice still owes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_allocations_within_invoice';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
-- A refund: from a live payment of the same account, never more than the part not applied and not already refunded.
CREATE FUNCTION fee_refunds_insert_guard() RETURNS trigger AS $$
DECLARE
  paid bigint;
  account uuid;
  used bigint;
BEGIN
  SELECT p.amount_paise, p.fee_account_id INTO paid, account
    FROM payments p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.payment_id FOR UPDATE;
  IF paid IS NULL THEN
    RETURN NEW; -- the foreign key refuses it
  END IF;
  IF account IS DISTINCT FROM NEW.fee_account_id THEN
    RAISE EXCEPTION 'a refund belongs to its payment''s fee account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_refunds_same_account';
  END IF;
  IF NEW.status <> 'requested' THEN
    RAISE EXCEPTION 'a refund starts as requested'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_refunds_status_order';
  END IF;
  IF payment_is_reversed(NEW.tenant_id, NEW.payment_id) THEN
    RAISE EXCEPTION 'a reversed payment cannot be refunded'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_refunds_payment_live';
  END IF;
  SELECT coalesce(sum(x.amount_paise), 0) INTO used FROM payment_allocations x
    WHERE x.tenant_id = NEW.tenant_id AND x.payment_id = NEW.payment_id AND payment_allocation_is_live(x.tenant_id, x.id);
  IF used + payment_refunds_held(NEW.tenant_id, NEW.payment_id) + NEW.amount_paise > paid THEN
    RAISE EXCEPTION 'a refund cannot exceed the part of the payment not applied to invoices'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_refunds_within_payment';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER fee_refunds_insert_guard BEFORE INSERT ON fee_refunds FOR EACH ROW EXECUTE FUNCTION fee_refunds_insert_guard();--> statement-breakpoint
-- A refund keeps everything it asked for; only a requested one is decided or cancelled, once. Never deleted.
CREATE FUNCTION fee_refunds_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'financial records are never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_refunds_no_delete';
  END IF;
  IF (NEW.tenant_id, NEW.payment_id, NEW.fee_account_id, NEW.branch_id, NEW.amount_paise, NEW.method,
      NEW.reference, NEW.paid_on, NEW.reason, NEW.requested_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.payment_id, OLD.fee_account_id, OLD.branch_id, OLD.amount_paise, OLD.method,
      OLD.reference, OLD.paid_on, OLD.reason, OLD.requested_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a refund keeps what was requested'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_refunds_frozen';
  END IF;
  IF OLD.status <> 'requested' OR NEW.status = 'requested' THEN
    RAISE EXCEPTION 'only a requested refund is decided, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_refunds_status_order';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER fee_refunds_guard BEFORE UPDATE OR DELETE ON fee_refunds FOR EACH ROW EXECUTE FUNCTION fee_refunds_guard();--> statement-breakpoint
CREATE TRIGGER fee_refunds_set_updated_at BEFORE UPDATE ON fee_refunds FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- An adjustment: on a live invoice of the same account, never more than the invoice still owes.
CREATE FUNCTION fee_adjustments_insert_guard() RETURNS trigger AS $$
DECLARE
  account uuid;
  total bigint;
  used bigint;
BEGIN
  SELECT i.fee_account_id INTO account
    FROM fee_invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id FOR UPDATE;
  IF account IS NULL THEN
    RETURN NEW; -- the foreign key refuses it
  END IF;
  IF account IS DISTINCT FROM NEW.fee_account_id THEN
    RAISE EXCEPTION 'an adjustment belongs to its invoice''s fee account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_adjustments_same_account';
  END IF;
  IF NEW.reversed_at IS NOT NULL THEN
    RAISE EXCEPTION 'an adjustment starts live'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_adjustments_frozen';
  END IF;
  IF EXISTS (SELECT 1 FROM fee_invoice_cancellations c WHERE c.tenant_id = NEW.tenant_id AND c.invoice_id = NEW.invoice_id) THEN
    RAISE EXCEPTION 'a cancelled invoice cannot be adjusted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_adjustments_invoice_live';
  END IF;
  SELECT coalesce(sum(it.amount_paise), 0) INTO total FROM fee_invoice_items it
    WHERE it.tenant_id = NEW.tenant_id AND it.invoice_id = NEW.invoice_id;
  SELECT coalesce(sum(x.amount_paise), 0) INTO used FROM payment_allocations x
    WHERE x.tenant_id = NEW.tenant_id AND x.invoice_id = NEW.invoice_id AND payment_allocation_is_live(x.tenant_id, x.id);
  IF used + invoice_adjusted(NEW.tenant_id, NEW.invoice_id) + NEW.amount_paise > total THEN
    RAISE EXCEPTION 'an adjustment cannot exceed what the invoice still owes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_adjustments_within_invoice';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER fee_adjustments_insert_guard BEFORE INSERT ON fee_adjustments FOR EACH ROW EXECUTE FUNCTION fee_adjustments_insert_guard();--> statement-breakpoint
-- An adjustment changes only by recording its reversal, once. Never deleted.
CREATE FUNCTION fee_adjustments_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'financial records are never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_adjustments_no_delete';
  END IF;
  IF (NEW.tenant_id, NEW.invoice_id, NEW.fee_account_id, NEW.branch_id, NEW.kind, NEW.amount_paise, NEW.reason,
      NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.invoice_id, OLD.fee_account_id, OLD.branch_id, OLD.kind, OLD.amount_paise, OLD.reason,
      OLD.created_by_user_id, OLD.created_at)
     OR OLD.reversed_at IS NOT NULL OR NEW.reversed_at IS NULL THEN
    RAISE EXCEPTION 'an adjustment is only reversed, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_adjustments_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER fee_adjustments_guard BEFORE UPDATE OR DELETE ON fee_adjustments FOR EACH ROW EXECUTE FUNCTION fee_adjustments_guard();--> statement-breakpoint
-- A payment with refunds requested or approved is not reversed; an invoice with live adjustments is not cancelled.
CREATE FUNCTION payment_reversals_unrefunded() RETURNS trigger AS $$
BEGIN
  IF payment_refunds_held(NEW.tenant_id, NEW.payment_id) > 0 THEN
    RAISE EXCEPTION 'reject or cancel the refunds of this payment before reversing it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_reversals_unrefunded';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER payment_reversals_unrefunded BEFORE INSERT ON payment_reversals FOR EACH ROW EXECUTE FUNCTION payment_reversals_unrefunded();--> statement-breakpoint
CREATE FUNCTION fee_invoice_cancellations_unadjusted() RETURNS trigger AS $$
BEGIN
  IF invoice_adjusted(NEW.tenant_id, NEW.invoice_id) > 0 THEN
    RAISE EXCEPTION 'reverse the adjustments on this invoice before cancelling it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_invoice_cancellations_unadjusted';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER fee_invoice_cancellations_unadjusted BEFORE INSERT ON fee_invoice_cancellations FOR EACH ROW EXECUTE FUNCTION fee_invoice_cancellations_unadjusted();--> statement-breakpoint
-- An expense changes only by being voided, once; a category only by its name or archiving. Neither is deleted.
CREATE FUNCTION expenses_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'financial records are never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expenses_no_delete';
  END IF;
  IF (NEW.tenant_id, NEW.branch_id, NEW.category_id, NEW.amount_paise, NEW.method, NEW.reference, NEW.paid_on,
      NEW.paid_by, NEW.payee, NEW.note, NEW.bill_file_id, NEW.idempotency_key, NEW.recorded_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.branch_id, OLD.category_id, OLD.amount_paise, OLD.method, OLD.reference, OLD.paid_on,
      OLD.paid_by, OLD.payee, OLD.note, OLD.bill_file_id, OLD.idempotency_key, OLD.recorded_by_user_id, OLD.created_at)
     OR OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL THEN
    RAISE EXCEPTION 'an expense is only voided, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expenses_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER expenses_guard BEFORE UPDATE OR DELETE ON expenses FOR EACH ROW EXECUTE FUNCTION expenses_guard();--> statement-breakpoint
CREATE FUNCTION expense_categories_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'expense categories are archived, never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_categories_no_delete';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER expense_categories_no_delete BEFORE DELETE ON expense_categories FOR EACH ROW EXECUTE FUNCTION expense_categories_no_delete();--> statement-breakpoint
CREATE TRIGGER expense_categories_set_updated_at BEFORE UPDATE ON expense_categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();
