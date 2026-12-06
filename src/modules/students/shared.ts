import { and, eq, ilike, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { schema } from "@/lib/db";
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

/**
 * SQL for "only the students this person may see", or null when they may see all of them (Phase 11, ADR-0010).
 * Someone limited to some branches sees a student only through an ENROLLMENT in one of their branches; a student
 * with no enrollment, or enrolled only elsewhere, stays hidden from them. No branches at all sees nothing.
 */
export function studentVisibility(context: AccessContext): SQL | null {
  const scope = context.branchScope;
  if (scope.kind === "all") return null;
  const ids = [...scope.branchIds];
  if (ids.length === 0) return sql`false`;
  const e = schema.studentEnrollments;
  return sql`exists (select 1 from ${e} where ${e.tenantId} = ${schema.students.tenantId} and ${e.studentId} = ${schema.students.id} and ${inArray(e.branchId, ids)})`;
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
