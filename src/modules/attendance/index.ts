// Public surface of the attendance module (Phase 20, ADR-0027). Server pages and actions import from here.
export * from "./errors";
export * from "./sessions";
export * from "./corrections";
export {
  DEFAULT_SESSION_LABEL,
  groupKey,
  parseGroupKey,
  type AttendanceGroup,
  type AttendanceMark,
  type CorrectionInput,
  type OpenSessionInput,
} from "./validators";
export * from "./format";
export * from "./absence-alerts";
export * from "./daily";
export {
  cardMode,
  getRegisterCards,
  type CardMode,
  type RegisterCards,
} from "./cards";
