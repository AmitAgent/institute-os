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
  | "provider_failed";

export class CarryonError extends Error {
  constructor(readonly reason: CarryonFailure) {
    super(`carryon: ${reason}`);
    this.name = "CarryonError";
  }
}
