-- Deletes ALL receipts, receipt lines and receipt numbers (the tables are dropped). Receipt numbers already handed to
-- families would be issued again. Never run on a database with real payments: export the receipts first.
DROP TRIGGER IF EXISTS payment_allocations_have_receipt_line ON payment_allocations;
DROP FUNCTION IF EXISTS payment_allocations_have_receipt_line();
DROP TRIGGER IF EXISTS payments_have_receipt ON payments;
DROP FUNCTION IF EXISTS payments_have_receipt();
DROP TABLE IF EXISTS receipt_lines;
DROP TABLE IF EXISTS receipts;
DROP TABLE IF EXISTS receipt_counters;
ALTER TABLE payment_allocations DROP CONSTRAINT IF EXISTS payment_allocations_tenant_id_payment_amount_key;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_tenant_id_amount_branch_key;
