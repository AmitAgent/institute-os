-- Deletes ALL invoice cancellations (the table is dropped): cancelled invoices would count as live again. Refused by the
-- unique key below if a month has been re-billed (two revisions of one month cannot both be revision-free). Only run
-- before any month was re-billed, and before Phase 17 payments exist.
DROP TRIGGER IF EXISTS fee_invoices_one_live_per_month ON fee_invoices;
DROP FUNCTION IF EXISTS fee_invoices_one_live_per_month();
DROP TABLE IF EXISTS fee_invoice_cancellations;
DROP FUNCTION IF EXISTS finance_record_frozen();
ALTER TABLE fee_invoices DROP CONSTRAINT IF EXISTS fee_invoices_revision_valid;
ALTER TABLE fee_invoices DROP CONSTRAINT IF EXISTS fee_invoices_account_period_revision_key;
ALTER TABLE fee_invoices DROP COLUMN IF EXISTS revision;
ALTER TABLE fee_invoices ADD CONSTRAINT fee_invoices_account_period_key UNIQUE (tenant_id, fee_account_id, period_month);
ALTER TABLE fee_invoice_items DROP CONSTRAINT IF EXISTS fee_invoice_items_invoice_head_key;
ALTER TABLE fee_invoice_items ADD CONSTRAINT fee_invoice_items_account_period_head_key UNIQUE (tenant_id, fee_account_id, period_month, fee_head_id);
