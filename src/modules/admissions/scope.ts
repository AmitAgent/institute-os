import { inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  canAccessBranch,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Branch scope for applications (Phase 11, ADR-0010), the same rule as enquiries: a person limited to some branches
 * works only on applications for those branches, an application that names no branch belongs to the whole institute
 * and is shown only to people with all-branch scope, and a limited person with no branches sees nothing (fail closed).
 */
export function branchInScope(
  context: AccessContext,
  branchId: string | null,
): boolean {
  if (hasAllBranches(context)) return true;
  return branchId !== null && canAccessBranch(context, branchId);
}

/** SQL for "only rows in my branches", or undefined when this person may see every branch. */
export function branchScopeSql(
  context: AccessContext,
  column: AnyPgColumn,
): SQL | undefined {
  const scope = context.branchScope;
  if (scope.kind === "all") return undefined;
  const ids = [...scope.branchIds];
  return ids.length === 0 ? sql`false` : inArray(column, ids);
}
