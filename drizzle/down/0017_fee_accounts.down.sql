-- Deletes ALL fee accounts (the table is dropped). Only before Phase 16 invoices refer to them. Re-applying 0017
-- recreates one account per enrollment.
DROP TRIGGER IF EXISTS fee_accounts_no_delete ON fee_accounts;
DROP TRIGGER IF EXISTS fee_accounts_no_update ON fee_accounts;
DROP FUNCTION IF EXISTS fee_accounts_frozen();
DROP TABLE IF EXISTS fee_accounts;
