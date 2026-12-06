import { MAX_ACADEMIC_YEAR_DAYS } from "@/lib/db/schema/academics";

/** Limits for school academic structure (Phase 12, ADR-0011). The database has matching CHECK constraints (migration 0009). */
export const MAX_NAME_LENGTH = 50;
export const MAX_SORT_ORDER = 1000;
export const EARLIEST_ACADEMIC_YEAR_START = "2000-01-01";
export { MAX_ACADEMIC_YEAR_DAYS };

/**
 * Which month an academic year starts in when a person asks for a suggested year (April for most Indian schools).
 * It only pre-fills a form: every year's real dates are whatever the owner saves, and nothing else reads this.
 */
export const DEFAULT_ACADEMIC_YEAR_START_MONTH = 4;
