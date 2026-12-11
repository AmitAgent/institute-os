// Public surface of the communications module (Phase 21, ADR-0028). Staff pages and actions import from here; the
// parent portal reaches notices only through its own access layer.
export * from "./errors";
export * from "./notices";
export { guardianAudienceFacts, listNoticesForGuardian } from "./audience";
export type { GuardianAudienceFacts, GuardianNotice } from "./audience";
export type {
  AudienceInput,
  NoticeDraftInput,
  PublishInput,
} from "./validators";
export { listNoticeAudienceOptions } from "./options";
export type { AudienceOptions, Choice } from "./options";
export * from "./format";
export {
  DEFAULT_NOTIFICATION_PREFERENCES,
  getGuardianNotificationPreferences,
  saveGuardianNotificationPreferences,
} from "./preferences";
export type { NotificationPreferences, PreferencesInput } from "./preferences";
