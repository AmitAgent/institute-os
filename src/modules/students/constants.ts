/** Limits for student and guardian records (Phase 10, ADR-0009). The database has matching CHECK constraints (migration 0007). */
export const MAX_NAME_LENGTH = 100;
export const MAX_PHONE_LENGTH = 20;
export const MIN_PHONE_DIGITS = 10;
export const MAX_PHONE_DIGITS = 15;
export const MAX_SEARCH_LENGTH = 100;
export const MIN_REASON_LENGTH = 3;
export const MAX_REASON_LENGTH = 200;
/** Earliest date of birth accepted (matches the database CHECK). */
export const EARLIEST_DATE_OF_BIRTH = "1990-01-01";
/** List page size, for students and guardians. */
export const PEOPLE_PAGE_SIZE = 25;

/**
 * Admission numbers (Phase 11, ADR-0010): `ADM-00001`, `ADM-00002`, ... per institute, issued once per student.
 * The format is an assumption until the owner confirms it; changing it later changes only these two lines and
 * `formatAdmissionNumber`, because the number is stored as plain text.
 */
export const ADMISSION_NUMBER_PREFIX = "ADM-";
export const ADMISSION_NUMBER_DIGITS = 5;

/** Who may move an enrollment from which status to which (README §7.2). Anything not listed is refused. */
export const ENROLLMENT_TRANSITIONS = {
  active: ["withdrawn", "completed"],
  withdrawn: ["active"],
  completed: ["active"],
} as const;
