/** Limits for student and guardian records (Phase 10, ADR-0009). The database has matching CHECK constraints (migration 0007). */
export const MAX_NAME_LENGTH = 100;
export const MAX_PHONE_LENGTH = 20;
export const MIN_PHONE_DIGITS = 7;
export const MAX_PHONE_DIGITS = 15;
export const MAX_SEARCH_LENGTH = 100;
export const MIN_REASON_LENGTH = 3;
export const MAX_REASON_LENGTH = 200;
/** Earliest date of birth accepted (matches the database CHECK). */
export const EARLIEST_DATE_OF_BIRTH = "1990-01-01";
/** List page size, for students and guardians. */
export const PEOPLE_PAGE_SIZE = 25;
