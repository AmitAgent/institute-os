-- Deletes ALL invoices and invoice numbers (the tables are dropped). Only before Phase 17 payments refer to them.
DROP TABLE IF EXISTS fee_invoice_items;
DROP TABLE IF EXISTS fee_invoices;
DROP TABLE IF EXISTS fee_invoice_counters;
DROP FUNCTION IF EXISTS fee_invoices_frozen();
ALTER TABLE fee_structures DROP CONSTRAINT IF EXISTS fee_structures_tenant_id_head_key;
ALTER TABLE fee_accounts DROP CONSTRAINT IF EXISTS fee_accounts_tenant_id_branch_key;
