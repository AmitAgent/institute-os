import { and, desc, eq } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { schema } from "@/lib/db";
import {
  MAINTENANCE_DUE_DAY,
  MAINTENANCE_FEE_PAISE,
  type MaintenanceStatus,
} from "@/lib/db/schema/maintenance";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";

/**
 * Institute OS maintenance charge (Phase 57, ADR-0062). The institute's owner reads it; only the provider's script
 * (`npm run maintenance`) records a month as paid or waived. The fee is fixed: ₹1,111 a month, due by the 10th.
 */
export { MAINTENANCE_DUE_DAY, MAINTENANCE_FEE_PAISE };

const mc = schema.maintenanceCharges;

export type MaintenanceMonth = {
  /** YYYY-MM */
  month: string;
  amountPaise: number;
  status: MaintenanceStatus;
  /** YYYY-MM-DD: the 10th of that month. */
  dueOn: string;
  overdue: boolean;
  paidOn: string | null;
  reference: string | null;
  note: string | null;
};

export type MaintenanceView = {
  feePaise: number;
  current: MaintenanceMonth;
  history: MaintenanceMonth[];
};

export class MaintenanceInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MaintenanceInputError";
  }
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const dueOnOf = (month: string) =>
  `${month}-${String(MAINTENANCE_DUE_DAY).padStart(2, "0")}`;

function toMonth(
  row: typeof mc.$inferSelect | undefined,
  month: string,
  today: string,
): MaintenanceMonth {
  const status = (row?.status ?? "due") as MaintenanceStatus;
  const dueOn = dueOnOf(month);
  return {
    month,
    amountPaise: row?.amountPaise ?? MAINTENANCE_FEE_PAISE,
    status,
    dueOn,
    overdue: status === "due" && today > dueOn,
    paidOn: row?.paidOn ?? null,
    reference: row?.reference ?? null,
    note: row?.note ?? null,
  };
}

/** The owner's view: this month (due even when no row exists yet) and up to 24 recorded months, newest first. */
export async function getMaintenanceView(
  db: Database,
  context: AccessContext,
): Promise<MaintenanceView> {
  assertCanAcrossAllBranches(context, "maintenance.view");
  const today = await institutionToday(db, context.tenantId);
  const month = today.slice(0, 7);
  const rows = await db
    .select()
    .from(mc)
    .where(eq(mc.tenantId, context.tenantId))
    .orderBy(desc(mc.periodMonth))
    .limit(24);
  const byMonth = new Map(rows.map((r) => [r.periodMonth.slice(0, 7), r]));
  return {
    feePaise: MAINTENANCE_FEE_PAISE,
    current: toMonth(byMonth.get(month), month, today),
    history: rows
      .filter((r) => r.periodMonth.slice(0, 7) !== month)
      .map((r) => toMonth(r, r.periodMonth.slice(0, 7), today)),
  };
}

export type RecordMaintenanceInput = {
  tenantId: string;
  /** YYYY-MM */
  month: string;
  status: MaintenanceStatus;
  /** YYYY-MM-DD, paid only. */
  paidOn?: string;
  reference?: string;
  note?: string;
};

/**
 * Provider-only (no signed-in member): records one month for one institute at the fixed fee. Used by
 * `scripts/maintenance.ts`, never by a page. Audit-logged with source "script".
 */
export async function recordMaintenance(
  db: Database,
  input: RecordMaintenanceInput,
): Promise<MaintenanceMonth> {
  if (!MONTH.test(input.month))
    throw new MaintenanceInputError("Month must look like 2026-12.");
  const reference = input.reference?.trim() || null;
  const note = input.note?.trim() || null;
  const paidOn = input.paidOn ?? null;
  if (input.status === "paid") {
    if (!paidOn || !DAY.test(paidOn))
      throw new MaintenanceInputError(
        "A paid month needs --paid-on YYYY-MM-DD.",
      );
    if (!reference)
      throw new MaintenanceInputError(
        "A paid month needs --reference (UPI or bank reference).",
      );
  }
  if (input.status === "waived" && !note)
    throw new MaintenanceInputError("A waived month needs --note (why).");
  if (reference && reference.length > 100)
    throw new MaintenanceInputError("Reference: at most 100 characters.");
  if (note && note.length > 300)
    throw new MaintenanceInputError("Note: at most 300 characters.");
  const periodMonth = `${input.month}-01`;
  const values = {
    amountPaise: MAINTENANCE_FEE_PAISE,
    status: input.status,
    paidOn: input.status === "paid" ? paidOn : null,
    reference: input.status === "paid" ? reference : null,
    note,
  };
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(mc)
      .where(
        and(eq(mc.tenantId, input.tenantId), eq(mc.periodMonth, periodMonth)),
      )
      .for("update");
    const [row] = before
      ? await tx.update(mc).set(values).where(eq(mc.id, before.id)).returning()
      : await tx
          .insert(mc)
          .values({ tenantId: input.tenantId, periodMonth, ...values })
          .returning();
    await writeAuditLog(tx, {
      tenantId: input.tenantId,
      actorUserId: null,
      source: "script",
      action: "maintenance.recorded",
      resourceType: "maintenance_charge",
      resourceId: row!.id,
      previousValues: before
        ? { status: before.status, paidOn: before.paidOn }
        : null,
      newValues: {
        month: input.month,
        status: values.status,
        paidOn: values.paidOn,
        amountPaise: values.amountPaise,
      },
    });
    const today = await institutionToday(tx, input.tenantId);
    return toMonth(row, input.month, today);
  });
}
