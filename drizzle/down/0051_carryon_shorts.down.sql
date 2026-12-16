-- Drops Shorts candidates, recordings and render jobs (Phase 37) and restores the Phase 32 upload sources. DATA LOSS:
-- candidates and render history. Recordings and rendered clips stay in storage under tenants/<id>/recording and
-- tenants/<id>/short (delete them there if wanted). Fails if any carryon_uploads row has source 'rendered': decide
-- what to do with those first. Drop later CarryON migrations first. Run by hand, then delete the 0051 row from
-- drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS carryon_render_jobs;
DROP TABLE IF EXISTS carryon_recordings;
DROP TABLE IF EXISTS carryon_short_candidates;
DROP FUNCTION IF EXISTS carryon_shorts_guard();
ALTER TABLE carryon_uploads DROP CONSTRAINT carryon_uploads_enums_valid;
ALTER TABLE carryon_uploads ADD CONSTRAINT carryon_uploads_enums_valid CHECK (source IN ('direct', 'attached')
  AND state IN ('uploading', 'processing', 'ready', 'failed', 'cancelled') AND privacy IN ('private', 'unlisted'));
ALTER TABLE carryon_uploads DROP CONSTRAINT carryon_uploads_session_valid;
ALTER TABLE carryon_uploads ADD CONSTRAINT carryon_uploads_session_valid CHECK ((session_encrypted IS NULL OR (state = 'uploading'
  AND session_encrypted ~ '^v1[.][0-9a-f]{8}[.]')) AND (source = 'direct' OR (session_encrypted IS NULL AND state <> 'uploading')));
