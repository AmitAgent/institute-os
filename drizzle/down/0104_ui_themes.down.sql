-- Removes themes, welcome lines and sign-in photos (ADR-0102). DATA LOSS: those choices and photos.
-- Run by hand, then delete the 0104 row from drizzle.__drizzle_migrations.
ALTER TABLE tenant_branding DROP COLUMN theme, DROP COLUMN welcome_line, DROP COLUMN signin_photo_path;
DROP TABLE institute_signin_photos;
