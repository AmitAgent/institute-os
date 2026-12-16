-- Drops the live class records (Phase 34). DATA LOSS: which YouTube broadcast belongs to which project is lost; the
-- broadcasts stay on YouTube (cancel them in YouTube Studio if wanted). Drop 0049 (live chat) first. Run by hand, then
-- delete the 0048 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS carryon_live_broadcasts;
DROP FUNCTION IF EXISTS carryon_live_broadcasts_guard();
