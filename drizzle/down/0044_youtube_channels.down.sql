-- Drops YouTube channels and their stored tokens (Phase 30). DATA LOSS: connection history is lost. REVOKE FIRST:
-- disconnect every channel in the app (or revoke at https://myaccount.google.com/permissions), because dropping the
-- table does not tell Google. Run by hand, then delete the 0044 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS youtube_credentials;
DROP TABLE IF EXISTS youtube_channels;
DROP FUNCTION IF EXISTS youtube_credentials_guard();
DROP FUNCTION IF EXISTS youtube_channels_guard();
