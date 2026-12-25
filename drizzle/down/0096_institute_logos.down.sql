-- Removes uploaded logos (ADR-0093). DATA LOSS: the logo files; institutes that use one are left without a logo.
-- Run by hand, then delete the 0096 row from drizzle.__drizzle_migrations.
UPDATE tenant_branding SET logo_path = NULL WHERE logo_path LIKE '/branding/logo/%';
DROP TABLE institute_logos;
