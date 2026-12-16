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
  | "video_in_use";

export class CarryonError extends Error {
  constructor(readonly reason: CarryonFailure) {
    super(`carryon: ${reason}`);
    this.name = "CarryonError";
  }
}
