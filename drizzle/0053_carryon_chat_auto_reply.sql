-- Live chat auto reply (ADR-0046). Adds the auto_reply mode, and marks drafts posted automatically or written by the
-- teacher in reply to a "needs you" message. No data changes.
ALTER TABLE "carryon_chat_sessions" DROP CONSTRAINT "carryon_chat_sessions_values_valid";--> statement-breakpoint
ALTER TABLE "carryon_reply_drafts" DROP CONSTRAINT "carryon_reply_drafts_values_valid";--> statement-breakpoint
ALTER TABLE "carryon_reply_drafts" ADD COLUMN "sent_automatically" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "carryon_reply_drafts" ADD COLUMN "by_teacher" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "carryon_chat_sessions" ADD CONSTRAINT "carryon_chat_sessions_values_valid" CHECK ("carryon_chat_sessions"."mode" IN ('ignore', 'draft_only', 'human_approval', 'auto_reply')
        AND "carryon_chat_sessions"."state" IN ('running', 'stopped', 'ended')
        AND char_length("carryon_chat_sessions"."lesson_context") BETWEEN 1 AND 4000
        AND "carryon_chat_sessions"."max_drafts" BETWEEN 1 AND 200
        AND "carryon_chat_sessions"."drafts_made" BETWEEN 0 AND "carryon_chat_sessions"."max_drafts"
        AND "carryon_chat_sessions"."messages_seen" >= 0
        AND "carryon_chat_sessions"."poll_interval_ms" BETWEEN 1000 AND 600000
        AND "carryon_chat_sessions"."failures" BETWEEN 0 AND 100
        AND char_length("carryon_chat_sessions"."live_chat_id") BETWEEN 1 AND 200
        AND ("carryon_chat_sessions"."page_token" IS NULL OR char_length("carryon_chat_sessions"."page_token") BETWEEN 1 AND 500)
        AND ("carryon_chat_sessions"."last_error" IS NULL OR "carryon_chat_sessions"."last_error" ~ '^[a-z0-9_]{1,60}$')
        AND ("carryon_chat_sessions"."state" = 'running') = ("carryon_chat_sessions"."ended_at" IS NULL));--> statement-breakpoint
ALTER TABLE "carryon_reply_drafts" ADD CONSTRAINT "carryon_reply_drafts_values_valid" CHECK ("carryon_reply_drafts"."state" IN ('pending', 'sent', 'discarded', 'failed')
        AND char_length("carryon_reply_drafts"."text") BETWEEN 1 AND 200
        AND ("carryon_reply_drafts"."error_code" IS NULL OR "carryon_reply_drafts"."error_code" ~ '^[a-z0-9_]{1,60}$')
        AND ("carryon_reply_drafts"."youtube_reply_id" IS NULL OR char_length("carryon_reply_drafts"."youtube_reply_id") BETWEEN 1 AND 200)
        AND ("carryon_reply_drafts"."state" = 'pending') = ("carryon_reply_drafts"."decided_at" IS NULL)
        AND ("carryon_reply_drafts"."state" = 'sent') = ("carryon_reply_drafts"."youtube_reply_id" IS NOT NULL)
        AND ("carryon_reply_drafts"."state" <> 'sent' OR "carryon_reply_drafts"."decided_by_user_id" IS NOT NULL)
        AND (NOT "carryon_reply_drafts"."sent_automatically" OR "carryon_reply_drafts"."state" IN ('sent', 'failed'))
        AND NOT ("carryon_reply_drafts"."sent_automatically" AND "carryon_reply_drafts"."by_teacher"));