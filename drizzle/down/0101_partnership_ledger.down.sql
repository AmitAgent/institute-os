-- Removes the partnership ledger (ADR-0097). DATA LOSS: partners, every investment, withdrawal, expense, payment and
-- approval. Take a backup first. Recharges and the old costs and helper payments stay in their own tables.
-- Run by hand, then delete the 0101 row from drizzle.__drizzle_migrations.
DROP TABLE finance_approvals, ledger_entries, ledger_transactions, ledger_accounts, partners;
DROP FUNCTION finance_approvals_guard, partners_shares, ledger_balanced, ledger_entries_post, ledger_accounts_guard, ledger_no_change;
