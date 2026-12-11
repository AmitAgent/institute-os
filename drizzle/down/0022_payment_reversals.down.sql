-- Deletes ALL payment and allocation reversals (the tables are dropped): reversed payments and allocations would count
-- as live again. Never run on a database with real payments: export them first.
DROP TABLE IF EXISTS payment_allocation_reversals;
DROP TABLE IF EXISTS payment_reversals;
DROP FUNCTION IF EXISTS payment_reversals_leave_nothing_allocated();
DROP FUNCTION IF EXISTS payment_reversals_lock_payment();
CREATE OR REPLACE FUNCTION payment_allocation_is_live(p_tenant uuid, p_allocation uuid) RETURNS boolean AS $$
BEGIN
  RETURN true;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION payment_is_reversed(p_tenant uuid, p_payment uuid) RETURNS boolean AS $$
BEGIN
  RETURN false;
END;
$$ LANGUAGE plpgsql;
