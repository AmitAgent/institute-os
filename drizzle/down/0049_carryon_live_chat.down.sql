-- Drops the live chat assistant (Phase 35). DATA LOSS: chat sessions and at most 7 days of chat messages and reply
-- drafts. Replies already posted stay in the YouTube chat. Run by hand, then delete the 0049 row from
-- drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS carryon_reply_drafts;
DROP TABLE IF EXISTS carryon_chat_messages;
DROP TABLE IF EXISTS carryon_chat_sessions;
DROP FUNCTION IF EXISTS carryon_reply_drafts_guard();
DROP FUNCTION IF EXISTS carryon_chat_sessions_guard();
