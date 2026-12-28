import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type {
  SalaryDayRule,
  SalaryItemKind,
  SalaryMethod,
} from "@/lib/db/schema/salary";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import { writeAuditLog } from "@/modules/audit";
import { idSchema } from "@/modules/finance/validators";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { myStaffRecord } from "@/modules/staff";

/**
 * Salary slips (ADR-0109), read from the stored salary alone, so that a slip printed twice is the same. Two ways in:
 *
 * - `officeSlip`: `salary.read`, in the branch the salary was paid from.
 * - `mySlips` and `mySlip`: the signed-in person's own staff record, and nothing else. No permission opens another
 *   person's slip here, and the staff member is never taken from the request.
 *
 * A voided salary has no slip.
 */
const sal = schema.salaries;
const items = schema.salarySetupItems;

export type SalarySlip = {
  id: string;
  staffId: string;
  staffName: string;
  /** `YYYY-MM` */
  month: string;
  branchName: string;
  paidOn: string;
  method: SalaryMethod | null;
  reference: string | null;
  dayRule: SalaryDayRule;
  monthDays: number;
  employedDays: number;
  lostHalves: number;
  paidLeaveHalves: number;
  monthlyPaise: number;
  allowancesPaise: number;
  notEmployedPaise: number;
  leavePaise: number;
  deductionsPaise: number;
  advancePaise: number;
  netPaise: number;
  items: { kind: SalaryItemKind; name: string; amountPaise: number }[];
};

async function loadSlip(
  db: Database,
  tenantId: string,
  salaryId: string,
  allowed: ReturnType<typeof and>,
): Promise<SalarySlip | null> {
  const id = idSchema.safeParse(salaryId);
  if (!id.success) return null;
  const b = schema.branches;
  const [row] = await db
    .select({ salary: sal, branchName: b.name })
    .from(sal)
    .innerJoin(b, and(eq(b.tenantId, sal.tenantId), eq(b.id, sal.branchId)))
    .where(
      and(
        eq(sal.tenantId, tenantId),
        eq(sal.id, id.data),
        isNull(sal.voidedAt),
        allowed,
      ),
    );
  if (!row) return null;
  const { salary } = row;
  const lines = await db
    .select({
      kind: items.kind,
      name: items.name,
      amountPaise: items.amountPaise,
    })
    .from(items)
    .where(and(eq(items.tenantId, tenantId), eq(items.setupId, salary.setupId)))
    .orderBy(asc(items.position));
  return {
    ...salary,
    month: salary.month.slice(0, 7),
    branchName: row.branchName,
    items: lines,
  };
}

export async function officeSlip(
  db: Database,
  context: AccessContext,
  salaryId: string,
): Promise<SalarySlip | null> {
  assertCan(context, "salary.read");
  return loadSlip(
    db,
    context.tenantId,
    salaryId,
    branchVisibility(context, sal.branchId),
  );
}

export async function mySlip(
  db: Database,
  context: AccessContext,
  salaryId: string,
): Promise<SalarySlip | null> {
  const own = await myStaffRecord(db, context);
  if (!own) return null;
  return loadSlip(db, context.tenantId, salaryId, eq(sal.staffId, own.id));
}

/** The signed-in person's paid salaries, newest month first; null when their sign-in has no staff record. */
export async function mySlips(db: Database, context: AccessContext) {
  const own = await myStaffRecord(db, context);
  if (!own) return null;
  const rows = await db
    .select({
      id: sal.id,
      month: sal.month,
      netPaise: sal.netPaise,
      paidOn: sal.paidOn,
      method: sal.method,
    })
    .from(sal)
    .where(
      and(
        eq(sal.tenantId, context.tenantId),
        eq(sal.staffId, own.id),
        isNull(sal.voidedAt),
      ),
    )
    .orderBy(desc(sal.month));
  return rows.map((r) => ({ ...r, month: r.month.slice(0, 7) }));
}

/** Every download is written down before the file is handed out, without an amount. */
export async function auditSlip(
  db: Database,
  context: AccessContext,
  slip: SalarySlip,
  own: boolean,
): Promise<void> {
  await writeAuditLog(db, {
    ...auditBase(context),
    action: "salary.slip_downloaded",
    resourceType: "salary",
    resourceId: slip.id,
    newValues: { staffId: slip.staffId, month: slip.month, own },
  });
}
