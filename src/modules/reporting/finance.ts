import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import {
  dailyCollections,
  outstandingByBranchProgram,
} from "@/modules/finance/reports";
import {
  AccessDeniedError,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { scopeSql, type DashboardFilter } from "./dashboard";

/**
 * Finance and approval cards (Phase 28B, ADR-0035). The money numbers ARE the 18B reports: the same functions, given
 * the dashboard's branch and program filter, so the totals cannot drift apart.
 */
export type FinanceMetrics = {
  collected: { count: number; totalPaise: number };
  reversed: { count: number; totalPaise: number };
  /** As of today, regardless of the date range. */
  outstanding: {
    asOf: string;
    outstandingPaise: number;
    overduePaise: number;
    openInvoices: number;
  };
};

/** Collections in the range and outstanding today (`fees.read`). */
export async function financeMetrics(
  db: Database,
  context: AccessContext,
  filter: DashboardFilter,
): Promise<FinanceMetrics> {
  if (!can(context, "fees.read")) throw new AccessDeniedError();
  const narrow = { branchId: filter.branchId, programId: filter.programId };
  const [collections, outstanding] = await Promise.all([
    dailyCollections(db, context, { from: filter.from, to: filter.to }, narrow),
    outstandingByBranchProgram(db, context, narrow),
  ]);
  return {
    collected: collections.total,
    reversed: collections.reversed,
    outstanding: {
      asOf: outstanding.asOf,
      outstandingPaise: outstanding.total.outstandingPaise,
      overduePaise: outstanding.total.overduePaise,
      openInvoices: outstanding.total.openInvoices,
    },
  };
}

export type WorkMetrics = {
  /** Pending approval requests this person could decide (null: not an approver). */
  pendingApprovals: number | null;
  /** Open, in progress or completed-awaiting-review tasks in scope (null: not a task manager). */
  openTasks: number | null;
  overdueTasks: number | null;
};

/** What is waiting, now (always live): approvals (`approvals.decide`) and tasks (`tasks.manage`). */
export async function workMetrics(
  db: Database,
  context: AccessContext,
  filter: Pick<DashboardFilter, "branchId">,
  today: string,
): Promise<WorkMetrics> {
  const result: WorkMetrics = {
    pendingApprovals: null,
    openTasks: null,
    overdueTasks: null,
  };
  if (can(context, "approvals.decide")) {
    const r = schema.approvalRequests;
    // Requests without a branch are institute-wide: everyone who may approve sees them, unless a branch is chosen.
    const scope = context.branchScope;
    const inScope =
      scope.kind === "all"
        ? sql`true`
        : sql`(${r.branchId} is null or ${scopeSql(context, { branchId: null }, r.branchId)})`;
    const [row] = await db
      .select({ n: sql<string>`count(*)::text` })
      .from(r)
      .where(
        and(
          eq(r.tenantId, context.tenantId),
          eq(r.status, "pending"),
          inScope,
          filter.branchId ? eq(r.branchId, filter.branchId) : undefined,
        ),
      );
    result.pendingApprovals = Number(row?.n ?? 0);
  }
  if (can(context, "tasks.manage")) {
    const t = schema.tasks;
    const scope = context.branchScope;
    const inScope =
      scope.kind === "all"
        ? sql`true`
        : sql`(${t.branchId} is null or ${scopeSql(context, { branchId: null }, t.branchId)})`;
    const [row] = await db
      .select({
        open: sql<string>`count(*)::text`,
        overdue: sql<string>`count(*) filter (where ${lt(t.dueOn, today)})::text`,
      })
      .from(t)
      .where(
        and(
          eq(t.tenantId, context.tenantId),
          inArray(t.status, ["open", "in_progress", "completed"]),
          inScope,
          filter.branchId ? eq(t.branchId, filter.branchId) : undefined,
        ),
      );
    result.openTasks = Number(row?.open ?? 0);
    result.overdueTasks = Number(row?.overdue ?? 0);
  }
  return result;
}
