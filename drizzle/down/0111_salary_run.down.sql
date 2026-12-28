-- Removes the monthly salary run and advances (ADR-0109). DATA LOSS: every paid salary, advance and recovery, the day rule,
-- and which leave types are unpaid. The expenses stay in the cashbook, but as ordinary expenses that everyone with
-- expenses.read can see, WITH NAMES. Run by hand, then delete the 0111 row from drizzle.__drizzle_migrations.
DROP TABLE salary_advance_recoveries;
DROP TABLE salary_advances;
DROP TABLE salaries;
DROP TABLE salary_settings;
DROP FUNCTION salary_payments_guard();
CREATE OR REPLACE FUNCTION expenses_guard() RETURNS trigger AS $$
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
$$ LANGUAGE plpgsql;
ALTER TABLE expenses DROP COLUMN salary;
ALTER TABLE leave_types DROP COLUMN paid;
