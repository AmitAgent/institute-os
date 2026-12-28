import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { SalaryMethod } from "@/lib/db/schema/salary";
import { messages } from "@/lib/messages";
import { auditBase } from "@/modules/academics-school/shared";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  postSalaryExpense,
  voidSalaryExpense,
} from "@/modules/finance/expenses";
import { addPaise } from "@/modules/finance/money";
import { amountSchema, idSchema } from "@/modules/finance/validators";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";
import { SalaryError } from "./errors";
import {
  lockPerson,
  MAX_MONTHS_AHEAD,
  maySet,
  monthNumber,
  monthSchema,
  visiblePerson,
} from "./setup";

/**
 * Salary advances (ADR-0109): money given now, taken back from the salaries of the coming months. Giving one is an
 * expense of that day; the salary it is taken from is then smaller, so the cashbook counts the money once.
 */
const adv = schema.salaryAdvances;
const rec = schema.salaryAdvanceRecoveries;
const sal = schema.salaries;
const m = messages.salary;

export const paymentFields = {
  method: z.enum(schema.SALARY_METHODS, m.chooseMethod),
  reference: z
    .string()
    .trim()
    .max(100, m.referenceLong)
    .transform((v) => v || null),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, m.chooseDay),
};
export const needsReference = (
  v: { method: SalaryMethod; reference: string | null },
  ctx: z.RefinementCtx,
) => {
  if (v.method !== "cash" && !v.reference)
    ctx.addIssue({
      code: "custom",
      path: ["reference"],
      message: m.referenceNeeded,
    });
};
export const voidReason = z
  .string()
  .trim()
  .min(3, m.reasonShort)
  .max(500, m.reasonLong);

export type AdvanceView = {
  id: string;
  staffId: string;
  amountPaise: number;
  instalmentPaise: number;
  recoveredPaise: number;
  balancePaise: number;
  /** `YYYY-MM` */
  firstMonth: string;
  givenOn: string;
  method: SalaryMethod;
  reference: string | null;
  cancelled: string | null;
};

/** The advances of some staff, oldest first. The caller has checked the permission and the branches. */
export async function loadAdvances(
  db: DbExecutor,
  tenantId: string,
  staffIds: string[],
): Promise<AdvanceView[]> {
  if (staffIds.length === 0) return [];
  const back = db
    .select({
      advanceId: rec.advanceId,
      paise: sql<string>`sum(${rec.amountPaise})`.as("paise"),
    })
    .from(rec)
    .innerJoin(
      sal,
      and(
        eq(sal.tenantId, rec.tenantId),
        eq(sal.id, rec.salaryId),
        isNull(sal.voidedAt),
      ),
    )
    .where(eq(rec.tenantId, tenantId))
    .groupBy(rec.advanceId)
    .as("back");
  const rows = await db
    .select({ row: adv, back: back.paise })
    .from(adv)
    .leftJoin(back, eq(back.advanceId, adv.id))
    .where(and(eq(adv.tenantId, tenantId), inArray(adv.staffId, staffIds)))
    .orderBy(asc(adv.givenOn), asc(adv.createdAt), asc(adv.id));
  return rows.map(({ row, back: paise }) => {
    const recoveredPaise = Number(paise ?? 0);
    return {
      id: row.id,
      staffId: row.staffId,
      amountPaise: row.amountPaise,
      instalmentPaise: row.instalmentPaise,
      recoveredPaise,
      balancePaise: row.voidedAt
        ? 0
        : addPaise(row.amountPaise, -recoveredPaise),
      firstMonth: row.firstMonth.slice(0, 7),
      givenOn: row.givenOn,
      method: row.method,
      reference: row.reference,
      cancelled: row.voidReason,
    };
  });
}

const advanceSchema = z
  .object({
    staffId: idSchema,
    idempotencyKey: z.string().trim().min(8, m.reload).max(80, m.reload),
    amount: amountSchema,
    instalment: amountSchema,
    firstMonth: monthSchema,
    ...paymentFields,
  })
  .superRefine(needsReference);
export type AdvanceInput = z.input<typeof advanceSchema>;

/** Gives an advance (`salary.manage`). Sending the same form twice gives it once. Audited without amounts. */
export async function giveAdvance(
  db: Database,
  context: AccessContext,
  input: AdvanceInput,
): Promise<{ id: string; status: "given" | "already" }> {
  assertCan(context, "salary.manage");
  const data = advanceSchema.parse(input);
  const { tenantId } = context;
  if (data.instalment > data.amount) throw new SalaryError("instalment");
  return db.transaction(async (tx) => {
    const person = await visiblePerson(tx, context, data.staffId);
    if (!person) throw new SalaryError("not_found");
    if (person.archivedAt) throw new SalaryError("archived");
    if (!maySet(context, person.membershipId))
      throw new SalaryError("own_advance");
    const today = await institutionToday(tx, tenantId);
    if (data.paidOn > today) throw new SalaryError("future");
    const month = monthNumber(data.firstMonth) - monthNumber(today.slice(0, 7));
    if (Math.abs(month) > MAX_MONTHS_AHEAD)
      throw new SalaryError("first_month");
    await lockPerson(tx, tenantId, person.staffId);
    const [existing] = await tx
      .select({
        id: adv.id,
        staffId: adv.staffId,
        amountPaise: adv.amountPaise,
      })
      .from(adv)
      .where(
        and(
          eq(adv.tenantId, tenantId),
          eq(adv.idempotencyKey, data.idempotencyKey),
        ),
      );
    if (existing) {
      if (
        existing.staffId !== person.staffId ||
        existing.amountPaise !== data.amount
      )
        throw new SalaryError("reload");
      return { id: existing.id, status: "already" as const };
    }
    const expenseId = await postSalaryExpense(tx, context, {
      key: `advance:${data.idempotencyKey}`,
      branchId: person.branchId,
      amountPaise: data.amount,
      method: data.method,
      reference: data.reference,
      paidOn: data.paidOn,
      payee: person.name,
      note: m.advanceNote,
    });
    const [row] = await tx
      .insert(adv)
      .values({
        tenantId,
        staffId: person.staffId,
        amountPaise: data.amount,
        instalmentPaise: data.instalment,
        firstMonth: `${data.firstMonth}-01`,
        givenOn: data.paidOn,
        method: data.method,
        reference: data.reference,
        expenseId,
        idempotencyKey: data.idempotencyKey,
        givenByUserId: context.userId,
      })
      .returning({ id: adv.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "salary.advance_given",
      resourceType: "salary_advance",
      resourceId: row!.id,
      newValues: {
        staffId: person.staffId,
        givenOn: data.paidOn,
        firstMonth: data.firstMonth,
        method: data.method,
      },
    });
    return { id: row!.id, status: "given" as const };
  });
}

/** Cancels an advance entered by mistake, while no salary has taken any of it back. Its expense is voided too. */
export async function cancelAdvance(
  db: Database,
  context: AccessContext,
  input: { advanceId: string; reason: string },
): Promise<void> {
  assertCan(context, "salary.manage");
  const reason = voidReason.parse(input.reason);
  const id = idSchema.safeParse(input.advanceId);
  if (!id.success) throw new SalaryError("not_found");
  const { tenantId } = context;
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ staffId: adv.staffId, expenseId: adv.expenseId })
      .from(adv)
      .where(and(eq(adv.tenantId, tenantId), eq(adv.id, id.data)));
    const person = row && (await visiblePerson(tx, context, row.staffId));
    if (!row || !person) throw new SalaryError("not_found");
    if (!maySet(context, person.membershipId))
      throw new SalaryError("own_advance");
    await lockPerson(tx, tenantId, row.staffId);
    const now = (await loadAdvances(tx, tenantId, [row.staffId])).find(
      (x) => x.id === id.data,
    )!;
    if (now.cancelled !== null) throw new SalaryError("voided");
    if (now.recoveredPaise > 0) throw new SalaryError("recovered");
    await tx
      .update(adv)
      .set({
        voidedAt: new Date(),
        voidedByUserId: context.userId,
        voidReason: reason,
      })
      .where(and(eq(adv.tenantId, tenantId), eq(adv.id, id.data)));
    await voidSalaryExpense(tx, context, row.expenseId, reason);
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "salary.advance_cancelled",
      resourceType: "salary_advance",
      resourceId: id.data,
      newValues: { staffId: row.staffId },
      reason,
    });
  });
}
