-- Removes promo Shorts (ADR-0101) and lets the retired CarryON tables be written again. DATA LOSS: promo settings, Shorts,
-- photos, openings, fee highlights, toppers, and every guardian's promo consent. Take a backup first, and delete the
-- files under tenants/<id>/promo_photo and promo_short. Work the migration closed (AutoPilot, uploads, renders) stays closed.
-- Run by hand, then delete the 0102 row from drizzle.__drizzle_migrations.
DROP TABLE carryon_promo_versions, carryon_promo_shorts, carryon_promo_settings,
  promo_photo_students, promo_photos, promo_openings, promo_fee_highlights, promo_toppers;
DROP FUNCTION carryon_promo_guard, promo_sources_guard, promo_photo_students_guard;
DROP FUNCTION carryon_retired CASCADE;
ALTER TABLE student_guardians DROP COLUMN may_appear_in_promos;
DELETE FROM institute_feature_flags WHERE key = 'carryon.promo_shorts';
-- A video uploaded as public is recorded as unlisted, the widest the old rule knows. YouTube itself is not changed.
ALTER TABLE carryon_uploads DISABLE TRIGGER USER;
UPDATE carryon_uploads SET privacy = 'unlisted' WHERE privacy = 'public';
ALTER TABLE carryon_uploads ENABLE TRIGGER USER;
ALTER TABLE carryon_uploads DROP CONSTRAINT carryon_uploads_enums_valid;
ALTER TABLE carryon_uploads ADD CONSTRAINT carryon_uploads_enums_valid CHECK (source IN ('direct', 'attached', 'rendered')
  AND state IN ('uploading', 'processing', 'ready', 'failed', 'cancelled') AND privacy IN ('private', 'unlisted'));
