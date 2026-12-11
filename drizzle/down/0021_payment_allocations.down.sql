-- Deletes ALL payment allocations (the table is dropped): every invoice would show as unpaid again. Only before reversals
-- (0022) exist, and never on a database with real payments: export them first.
DROP TRIGGER IF EXISTS fee_invoice_cancellations_unallocated ON fee_invoice_cancellations;
DROP FUNCTION IF EXISTS fee_invoice_cancellations_unallocated();
DROP TABLE IF EXISTS payment_allocations;
DROP FUNCTION IF EXISTS payment_allocations_within_limits();
DROP FUNCTION IF EXISTS payment_allocation_is_live(uuid, uuid);
DROP FUNCTION IF EXISTS payment_is_reversed(uuid, uuid);
