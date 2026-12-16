-- Drops thumbnail versions (Phase 33). DATA LOSS: version history and approvals are lost, and the images stay in
-- storage under tenants/<id>/thumbnail/ with nothing pointing at them (delete them there if wanted). Run by hand, then
-- delete the 0047 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS carryon_thumbnails;
DROP FUNCTION IF EXISTS carryon_thumbnails_guard();
