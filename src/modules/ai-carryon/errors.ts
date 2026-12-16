/**
 * Known CarryON refusals (Phase 29, ADR-0036). The reason is a code; screens turn it into words. Never carries a
 * provider's raw error text, a prompt or a token.
 */
export type CarryonFailure =
  | "no_workspace"
  | "workspace_exists"
  | "workspace_paused"
  | "over_budget"
  | "provider_off"
  | "provider_failed"
  // YouTube (Phase 30)
  | "youtube_off"
  | "oauth_state_invalid"
  | "oauth_denied"
  | "oauth_failed"
  | "no_refresh_token"
  | "scope_missing"
  | "no_channel"
  | "several_channels"
  | "channel_exists"
  | "not_connected"
  | "reconnect_needed"
  | "youtube_unavailable"
  // Content projects and metadata (Phase 31)
  | "project_not_found"
  | "project_approved"
  | "wrong_state"
  | "ai_output_invalid"
  | "branding_too_long"
  | "stale_version"
  | "project_in_use"
  // Uploads (Phase 32)
  | "publish_access_missing"
  | "not_approved"
  | "wrong_content_type"
  | "upload_exists"
  | "upload_not_found"
  | "upload_not_active"
  | "video_not_found"
  | "video_not_on_channel"
  | "video_in_use"
  // Thumbnails (Phase 33)
  | "brief_too_long"
  | "brief_missing"
  | "thumbnail_empty"
  | "thumbnail_too_large"
  | "thumbnail_type"
  | "thumbnail_too_small"
  | "thumbnail_shape"
  | "no_image_provider"
  | "thumbnail_not_found"
  | "checklist_incomplete"
  | "thumbnail_not_approved"
  | "no_video_yet"
  // Live classes (Phase 34)
  | "confirmation_required"
  | "stream_not_found"
  | "bad_schedule"
  | "live_disabled"
  | "broadcast_exists"
  | "live_not_enabled"
  | "broadcast_not_found"
  | "broadcast_started"
  // Live chat (Phase 35)
  | "bad_chat_mode"
  | "lesson_context_invalid"
  | "chat_limit_invalid"
  | "chat_not_available"
  | "chat_running"
  | "chat_session_not_found"
  | "chat_stopped"
  | "draft_not_found"
  | "draft_decided"
  | "approval_mode_off"
  | "reply_refused"
  | "chat_message_not_found"
  // Transcripts and learning drafts (Phase 36)
  | "transcript_exists"
  | "transcript_not_found"
  | "transcript_not_approved"
  | "captions_unreadable"
  | "learning_not_found"
  | "learning_not_approved"
  | "learning_linked"
  // Shorts (Phase 37)
  | "bad_clip"
  | "candidate_not_found"
  | "recording_invalid"
  | "recording_exists"
  | "recording_not_found"
  | "recording_missing"
  | "render_not_found"
  | "render_not_approved"
  // Weekly AutoPilot (Phase 38)
  | "autopilot_not_configured"
  | "autopilot_disabled"
  | "autopilot_run_not_found"
  | "autopilot_not_approved"
  | "owner_lost_access";

export class CarryonError extends Error {
  constructor(readonly reason: CarryonFailure) {
    super(`carryon: ${reason}`);
    this.name = "CarryonError";
  }
}
