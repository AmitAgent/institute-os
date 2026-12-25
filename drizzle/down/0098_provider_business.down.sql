-- Removes the provider's business records (ADR-0095). DATA LOSS: institute details, helpers, support requests and
-- helper payments. Run by hand, then delete the 0098 row from drizzle.__drizzle_migrations.
DROP TABLE provider_helper_payments, provider_support_requests, provider_helper_links, provider_helpers, provider_institutes;
DROP FUNCTION provider_helper_payments_guard();
