-- Removes Phase 56 two-factor (ADR-0084). DATA LOSS: every authenticator secret and backup code; users sign in with
-- their password only. Run by hand, then delete the 0087 row from drizzle.__drizzle_migrations.
DROP TABLE two_factors;
ALTER TABLE users DROP COLUMN two_factor_enabled;
