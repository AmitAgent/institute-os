import type { JobHandlers } from "./runner";

/**
 * The handlers the cron route runs, by `event.channel` (Phase 25, ADR-0032). A job with no handler fails with
 * `no_handler` rather than looping.
 */
export function jobHandlers(): JobHandlers {
  return {};
}
