-- Removes website templates and photos (ADR-0094). DATA LOSS: the photos and each institute's choice of template.
-- Run by hand, then delete the 0097 row from drizzle.__drizzle_migrations.
DROP TABLE website_photos;
ALTER TABLE tenant_branding DROP COLUMN website_template;
