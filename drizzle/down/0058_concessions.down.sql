-- Removes concessions (Phase 43, ADR-0051). Refuses to run once any invoice carries a concession line: removing those
-- lines would change past invoices' totals. Run by hand, then delete the 0058 row from drizzle.__drizzle_migrations.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fee_invoice_items WHERE kind = 'concession') THEN
    RAISE EXCEPTION 'invoices carry concession lines: this migration cannot be undone without changing them';
  END IF;
END $$;
DROP TRIGGER fee_invoice_items_concession_guard ON fee_invoice_items;
DROP FUNCTION fee_invoice_items_concession_guard();
ALTER TABLE fee_invoice_items DROP CONSTRAINT fee_invoice_items_concession_fk;
ALTER TABLE fee_invoice_items DROP CONSTRAINT fee_invoice_items_invoice_concession_key;
ALTER TABLE fee_invoice_items DROP CONSTRAINT fee_invoice_items_amount_valid;
DROP INDEX fee_invoice_items_invoice_head_key;
ALTER TABLE fee_invoice_items DROP COLUMN concession_id;
ALTER TABLE fee_invoice_items DROP COLUMN kind;
ALTER TABLE fee_invoice_items ADD CONSTRAINT fee_invoice_items_invoice_head_key UNIQUE (tenant_id, invoice_id, fee_head_id);
ALTER TABLE fee_invoice_items ADD CONSTRAINT fee_invoice_items_amount_valid
  CHECK (amount_paise > 0 AND amount_paise <= 1000000000);
DROP TABLE fee_concessions;
DROP TABLE fee_concession_types;
DROP FUNCTION fee_concessions_guard();
DROP FUNCTION fee_concession_types_no_delete();
ALTER TABLE approval_requests DISABLE TRIGGER approval_requests_guard;
DELETE FROM approval_requests WHERE action = 'fee_concession';
ALTER TABLE approval_requests ENABLE TRIGGER approval_requests_guard;
DELETE FROM approval_policies WHERE action = 'fee_concession';
ALTER TABLE approval_policies DROP CONSTRAINT approval_policies_limit_valid;
ALTER TABLE approval_policies DROP COLUMN limit_paise;
ALTER TABLE approval_policies DROP CONSTRAINT approval_policies_action_valid;
ALTER TABLE approval_policies ADD CONSTRAINT approval_policies_action_valid CHECK (action IN ('fee_structure.update'));
ALTER TABLE approval_requests DROP CONSTRAINT approval_requests_action_valid;
ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_action_valid CHECK (action IN ('fee_structure.update'));
