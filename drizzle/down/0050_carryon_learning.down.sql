-- Drops transcripts and learning drafts (Phase 36). DATA LOSS: transcripts and generated chapters, notes and quizzes.
-- Library items already made from them stay in the learning library. Drop later CarryON migrations first. Run by
-- hand, then delete the 0050 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS carryon_learning_drafts;
DROP TABLE IF EXISTS carryon_transcripts;
DROP FUNCTION IF EXISTS carryon_learning_drafts_guard();
DROP FUNCTION IF EXISTS carryon_transcripts_guard();
