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
  // Uploads (Phase 32)
  | "publish_access_missing"
  | "not_approved"
  | "upload_exists"
  | "upload_not_found"
  | "upload_not_active"
  | "confirmation_required"
  // Promo Shorts (Phase 92, ADR-0101)
  | "promo_off"
  | "promo_not_found"
  | "promo_queue_full"
  | "promo_no_facts"
  | "wrong_state"
  | "stale_version"
  | "ai_output_invalid"
  | "names_student"
  | "source_withdrawn"
  | "render_not_ready"
  | "on_youtube"
  | "owner_lost_access"
  // The archive of retired parts
  | "archive_file_not_found";

export class CarryonError extends Error {
  constructor(readonly reason: CarryonFailure) {
    super(`carryon: ${reason}`);
    this.name = "CarryonError";
  }
}
