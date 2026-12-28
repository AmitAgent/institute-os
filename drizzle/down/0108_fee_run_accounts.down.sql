-- Removes the two fee account counts of billing runs (Phase 110, ADR-0106). DATA LOSS: those counts only; the accounts and
-- invoices stay. Run by hand, then delete the 0108 row from drizzle.__drizzle_migrations.
ALTER TABLE fee_billing_runs DROP CONSTRAINT fee_billing_runs_accounts_valid;
ALTER TABLE fee_billing_runs DROP COLUMN accounts_opened, DROP COLUMN no_account;
