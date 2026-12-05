import { and, eq, ilike, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Who sees student and guardian records at all.
 *
 * A student has no branch until Phase 11 gives them an enrollment, so there is nothing to scope them by yet.
 * Until then only people who work across ALL branches see or change these records. A branch-limited person
 * sees nothing (fail closed), exactly like an enquiry that names no branch. Phase 11 widens this to "students
 * enrolled in my branches".
 */
export function seesPeopleRecords(context: AccessContext): boolean {
  return hasAllBranches(context);
}

/** A page number: a whole number from 1 up, otherwise 1. */
export function normalisePage(value: number | undefined): number {
  return Number.isInteger(value) && (value as number) >= 1
    ? Math.min(value as number, 10_000)
    : 1;
}

/** LIKE special characters in a search are matched literally. */
export function containsPattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** The tenant filter plus an optional case-insensitive name search. */
export function tenantNameFilter(
  tenantId: string,
  columns: { tenantId: AnyPgColumn; fullName: AnyPgColumn },
  search: string | null,
): SQL {
  const filters: SQL[] = [eq(columns.tenantId, tenantId)];
  if (search) filters.push(ilike(columns.fullName, containsPattern(search)));
  return and(...filters) as SQL;
}

/** The names of the fields whose values differ. Values themselves are personal data and never go in the activity log. */
export function changedFields<T extends Record<string, unknown>>(
  before: T,
  after: T,
): string[] {
  return Object.keys(after).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
}
