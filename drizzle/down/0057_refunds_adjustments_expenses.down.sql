-- Removes refunds, adjustments and expenses (Phase 42, ADR-0050). DATA LOSS: every refund, adjustment, expense and
-- expense category, the stored_files rows of expense bills (the objects stay in the bucket under
-- tenants/<id>/expense_bill/: delete them there by hand), and the balance printed on receipts since Phase 42.
-- Run by hand, then delete the 0057 row from drizzle.__drizzle_migrations.
DROP TRIGGER payment_reversals_unrefunded ON payment_reversals;
DROP TRIGGER fee_invoice_cancellations_unadjusted ON fee_invoice_cancellations;
DROP FUNCTION payment_reversals_unrefunded();
DROP FUNCTION fee_invoice_cancellations_unadjusted();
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
DROP TABLE expenses;
DROP TABLE expense_categories;
DROP TABLE fee_adjustments;
DROP TABLE fee_refunds;
DROP FUNCTION fee_refunds_insert_guard();
DROP FUNCTION fee_refunds_guard();
DROP FUNCTION fee_adjustments_insert_guard();
DROP FUNCTION fee_adjustments_guard();
DROP FUNCTION expenses_guard();
DROP FUNCTION expense_categories_no_delete();
DROP FUNCTION payment_refunds_held(uuid, uuid);
DROP FUNCTION invoice_adjusted(uuid, uuid);
ALTER TABLE receipts DROP COLUMN balance_after_paise;
ALTER TABLE stored_files DISABLE TRIGGER stored_files_no_change;
DELETE FROM stored_files WHERE purpose = 'expense_bill';
ALTER TABLE stored_files ENABLE TRIGGER stored_files_no_change;
ALTER TABLE stored_files DROP CONSTRAINT stored_files_purpose_valid;
ALTER TABLE stored_files ADD CONSTRAINT stored_files_purpose_valid CHECK (purpose IN ('homework', 'resource', 'task', 'report_card'));
