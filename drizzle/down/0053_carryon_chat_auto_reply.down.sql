-- Removes live chat auto reply (ADR-0046). Running auto_reply sessions become human_approval first. DATA LOSS: only the
-- sent_automatically and by_teacher flags. Run by hand, then delete the 0053 row from drizzle.__drizzle_migrations.
UPDATE carryon_chat_sessions SET mode = 'human_approval' WHERE mode = 'auto_reply';
ALTER TABLE carryon_chat_sessions DROP CONSTRAINT carryon_chat_sessions_values_valid;
ALTER TABLE carryon_chat_sessions ADD CONSTRAINT carryon_chat_sessions_values_valid CHECK (mode IN ('ignore', 'draft_only', 'human_approval')
  AND state IN ('running', 'stopped', 'ended')
  AND char_length(lesson_context) BETWEEN 1 AND 4000
  AND max_drafts BETWEEN 1 AND 200
  AND drafts_made BETWEEN 0 AND max_drafts
  AND messages_seen >= 0
  AND poll_interval_ms BETWEEN 1000 AND 600000
  AND failures BETWEEN 0 AND 100
  AND char_length(live_chat_id) BETWEEN 1 AND 200
  AND (page_token IS NULL OR char_length(page_token) BETWEEN 1 AND 500)
  AND (last_error IS NULL OR last_error ~ '^[a-z0-9_]{1,60}$')
  AND (state = 'running') = (ended_at IS NULL));
ALTER TABLE carryon_reply_drafts DROP CONSTRAINT carryon_reply_drafts_values_valid;
ALTER TABLE carryon_reply_drafts DROP COLUMN sent_automatically;
ALTER TABLE carryon_reply_drafts DROP COLUMN by_teacher;
ALTER TABLE carryon_reply_drafts ADD CONSTRAINT carryon_reply_drafts_values_valid CHECK (state IN ('pending', 'sent', 'discarded', 'failed')
  AND char_length(text) BETWEEN 1 AND 200
  AND (error_code IS NULL OR error_code ~ '^[a-z0-9_]{1,60}$')
  AND (youtube_reply_id IS NULL OR char_length(youtube_reply_id) BETWEEN 1 AND 200)
  AND (state = 'pending') = (decided_at IS NULL)
  AND (state = 'sent') = (youtube_reply_id IS NOT NULL)
  AND (state <> 'sent' OR decided_by_user_id IS NOT NULL));
