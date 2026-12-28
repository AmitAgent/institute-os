import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  CONCESSION_BASES,
  CONCESSION_CATEGORIES,
  type ConcessionBasis,
  type ConcessionCategory,
  type ConcessionStatus,
} from "@/lib/db/schema/finance";
import {
  writeAuditLog,
  type DbExecutor,
  type DbTransaction,
} from "@/modules/audit";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import {
  AccessDeniedError,
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { FinanceNotFoundError } from "./errors";
import { addPaise, formatPaise } from "./money";
import { amountSchema, idSchema } from "./validators";

/**
 * Concessions (Phase 43, ADR-0051). A concession takes a percentage or a fixed amount off one fee head of one fee
 * account, from a month until a month or until ended. It is proposed (`fees.propose` or `fees.configure`), then
 * approved through the approvals engine (`fee_concession`, see `tasks-approvals/approvals.ts`), and only then goes on
 * invoices generated afterwards, as a negative line that never takes the head below zero. Past invoices never change.
 */
const ct = schema.feeConcessionTypes;
const fc = schema.feeConcessions;

export class ConcessionError extends Error {
  constructor(
    readonly reason: "type" | "head" | "state" | "months" | "one_time",
  ) {
    super(
      {
        type: "Choose a concession type that exists and is not archived.",
        head: "Choose a fee head that exists and is not archived.",
        state: "This concession has already been decided or ended.",
        months: "The last month cannot be before the first month.",
        one_time:
          "A one-time waiver is for one month: leave the last month empty or the same as the first.",
      }[reason],
    );
    this.name = "ConcessionError";
  }
}

// ---------------------------------------------------------------- types

const typeSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the type a name.")
    .max(60, "Use at most 60 characters."),
  category: z.enum(CONCESSION_CATEGORIES, "Choose a kind."),
});

export async function createConcessionType(
  db: Database,
  context: AccessContext,
  input: z.input<typeof typeSchema>,
): Promise<{ id: string }> {
  assertCan(context, "fees.configure");
  const data = typeSchema.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(ct)
      .values({ tenantId: context.tenantId, ...data })
      .onConflictDoNothing()
      .returning({ id: ct.id });
    if (!row) {
      const [existing] = await tx
        .select({ id: ct.id })
        .from(ct)
        .where(
          and(
            eq(ct.tenantId, context.tenantId),
            sql`lower(${ct.name}) = lower(${data.name})`,
          ),
        );
      return { id: existing!.id };
    }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "fee_concession_type.created",
      resourceType: "fee_concession_type",
      resourceId: row.id,
      newValues: data,
    });
    return row;
  });
}

export async function archiveConcessionType(
  db: Database,
  context: AccessContext,
  typeId: string,
): Promise<void> {
  assertCan(context, "fees.configure");
  const id = idSchema.safeParse(typeId);
  if (!id.success) throw new ConcessionError("type");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(ct)
      .set({ archivedAt: new Date() })
      .where(
        and(
          eq(ct.tenantId, context.tenantId),
          eq(ct.id, id.data),
          isNull(ct.archivedAt),
        ),
      )
      .returning({ id: ct.id });
    if (!row) return;
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "fee_concession_type.archived",
      resourceType: "fee_concession_type",
      resourceId: row.id,
    });
  });
}

export async function listConcessionTypes(
  db: Database,
  context: AccessContext,
): Promise<{ id: string; name: string; category: ConcessionCategory }[]> {
  assertCan(context, "fees.read");
  const rows = await db
    .select({ id: ct.id, name: ct.name, category: ct.category })
    .from(ct)
    .where(and(eq(ct.tenantId, context.tenantId), isNull(ct.archivedAt)))
    .orderBy(asc(ct.name));
  return rows.map((r) => ({
    ...r,
    category: r.category as ConcessionCategory,
  }));
}

// ---------------------------------------------------------------- proposals

const monthSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month.");

/** "12.5" → 1250 basis points. Up to two decimals, more than 0 and at most 100. */
export function parsePercent(text: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(
    text.trim().replace(/%$/, ""),
  );
  if (!match) return null;
  const bp = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return bp >= 1 && bp <= 10000 ? bp : null;
}

export const concessionSchema = z
  .object({
    feeAccountId: idSchema,
    typeId: idSchema,
    feeHeadId: idSchema,
    basis: z.enum(CONCESSION_BASES, "Choose percentage or fixed amount."),
    percent: z.string().optional(),
    amount: z.union([z.string(), z.number()]).optional(),
    fromMonth: monthSchema,
    toMonth: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      monthSchema.optional(),
    ),
    reason: z
      .string()
      .trim()
      .min(3, "Give a reason of at least 3 characters.")
      .max(500, "Use at most 500 characters."),
  })
  .transform((v, ctx) => {
    let percentBp: number | null = null;
    let amountPaise: number | null = null;
    if (v.basis === "percent") {
      percentBp = parsePercent(v.percent ?? "");
      if (percentBp === null) {
        ctx.addIssue({
          code: "custom",
          path: ["percent"],
          message: "Enter a percentage between 0.01 and 100.",
        });
        return z.NEVER;
      }
    } else {
      const parsed = amountSchema.safeParse(v.amount ?? "");
      if (!parsed.success) {
        ctx.addIssue({
          code: "custom",
          path: ["amount"],
          message: "Enter an amount in rupees.",
        });
        return z.NEVER;
      }
      amountPaise = parsed.data;
    }
    if (v.toMonth && v.toMonth < v.fromMonth) {
      ctx.addIssue({
        code: "custom",
        path: ["toMonth"],
        message: new ConcessionError("months").message,
      });
      return z.NEVER;
    }
    return {
      feeAccountId: v.feeAccountId,
      typeId: v.typeId,
      feeHeadId: v.feeHeadId,
      basis: v.basis,
      percentBp,
      amountPaise,
      fromMonth: `${v.fromMonth}-01`,
      toMonth: v.toMonth ? `${v.toMonth}-01` : null,
      reason: v.reason,
    };
  });
export type ConcessionInput = z.input<typeof concessionSchema>;

/** May this person propose concessions at all? */
export function canProposeConcession(context: AccessContext): boolean {
  return can(context, "fees.propose") || can(context, "fees.configure");
}

/**
 * Inserts a proposed concession (inside the caller's transaction) and returns what the approval request needs: its
 * branch, its monthly worth (fixed amount, or the percentage of the head's highest current fee for the account's
 * branch and program) and a summary for the approver. Checks the account's branch, the type and the head.
 */
export async function insertConcessionProposalTx(
  tx: DbTransaction,
  context: AccessContext,
  input: ConcessionInput,
): Promise<{
  id: string;
  branchId: string;
  worthPaise: number;
  summary: Record<string, unknown>;
}> {
  if (!canProposeConcession(context)) throw new AccessDeniedError();
  const data = concessionSchema.parse(input);
  const fa = schema.feeAccounts;
  const [account] = await tx
    .select({
      id: fa.id,
      branchId: fa.branchId,
      branchProgramId: fa.branchProgramId,
      studentName: schema.students.fullName,
    })
    .from(fa)
    .innerJoin(
      schema.studentEnrollments,
      and(
        eq(schema.studentEnrollments.tenantId, fa.tenantId),
        eq(schema.studentEnrollments.id, fa.enrollmentId),
      ),
    )
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, fa.tenantId),
        eq(schema.students.id, schema.studentEnrollments.studentId),
      ),
    )
    .where(
      and(eq(fa.tenantId, context.tenantId), eq(fa.id, data.feeAccountId)),
    );
  if (!account || !canAccessBranch(context, account.branchId))
    throw new FinanceNotFoundError("fee account");
  const [type] = await tx
    .select({ id: ct.id, name: ct.name, category: ct.category })
    .from(ct)
    .where(
      and(
        eq(ct.tenantId, context.tenantId),
        eq(ct.id, data.typeId),
        isNull(ct.archivedAt),
      ),
    );
  if (!type) throw new ConcessionError("type");
  if (
    type.category === "one_time_waiver" &&
    data.toMonth !== null &&
    data.toMonth !== data.fromMonth
  )
    throw new ConcessionError("one_time");
  const toMonth =
    type.category === "one_time_waiver" ? data.fromMonth : data.toMonth;
  const h = schema.feeHeads;
  const [head] = await tx
    .select({ id: h.id, name: h.name })
    .from(h)
    .where(
      and(
        eq(h.tenantId, context.tenantId),
        eq(h.id, data.feeHeadId),
        isNull(h.archivedAt),
      ),
    );
  if (!head) throw new ConcessionError("head");
  const s = schema.feeStructures;
  const [fee] = await tx
    .select({ max: sql<string>`coalesce(max(${s.amountPaise}), 0)::text` })
    .from(s)
    .where(
      and(
        eq(s.tenantId, context.tenantId),
        eq(s.branchProgramId, account.branchProgramId),
        eq(s.feeHeadId, head.id),
        isNull(s.archivedAt),
      ),
    );
  const worthPaise =
    data.basis === "fixed"
      ? data.amountPaise!
      : Math.floor((Number(fee?.max ?? 0) * data.percentBp!) / 10000);
  const [row] = await tx
    .insert(fc)
    .values({
      tenantId: context.tenantId,
      feeAccountId: account.id,
      branchId: account.branchId,
      typeId: type.id,
      feeHeadId: head.id,
      basis: data.basis,
      percentBp: data.percentBp,
      amountPaise: data.amountPaise,
      fromMonth: data.fromMonth,
      toMonth,
      reason: data.reason,
      proposedByUserId: context.userId,
    })
    .returning({ id: fc.id });
  const summary = {
    student: account.studentName,
    type: type.name,
    feeHead: head.name,
    value:
      data.basis === "percent"
        ? `${data.percentBp! / 100}%`
        : formatPaise(data.amountPaise!),
    fromMonth: data.fromMonth.slice(0, 7),
    toMonth: toMonth ? toMonth.slice(0, 7) : "until ended",
    worthPaise,
  };
  await writeAuditLog(tx, {
    ...auditBase(context),
    action: "fee_concession.proposed",
    resourceType: "fee_concession",
    resourceId: row!.id,
    newValues: { ...summary, student: undefined, feeAccountId: account.id },
    reason: data.reason,
  });
  return { id: row!.id, branchId: account.branchId, worthPaise, summary };
}

async function lockConcession(
  tx: DbTransaction,
  context: AccessContext,
  concessionId: string,
) {
  const [row] = await tx
    .select()
    .from(fc)
    .where(and(eq(fc.tenantId, context.tenantId), eq(fc.id, concessionId)))
    .for("update");
  if (!row || !canAccessBranch(context, row.branchId))
    throw new FinanceNotFoundError("concession");
  return row;
}

/** Marks a proposed concession approved (inside the approval's transaction). Audited. */
export async function approveConcessionTx(
  tx: DbTransaction,
  approver: AccessContext,
  concessionId: string,
  options: { requestId?: string; note?: string | null } = {},
): Promise<void> {
  const row = await lockConcession(tx, approver, concessionId);
  if (row.status !== "proposed") throw new ConcessionError("state");
  await tx
    .update(fc)
    .set({
      status: "approved",
      decidedByUserId: approver.userId,
      decidedAt: new Date(),
      decisionNote: options.note ?? null,
      approvalRequestId: options.requestId ?? row.approvalRequestId,
    })
    .where(eq(fc.id, row.id));
  await writeAuditLog(tx, {
    ...auditBase(approver),
    action: "fee_concession.approved",
    resourceType: "fee_concession",
    resourceId: row.id,
    newValues: { requestId: options.requestId ?? null },
  });
}

/** Closes a proposed concession as rejected (by an approver) or cancelled (withdrawn by its proposer). Audited. */
export async function closeConcessionTx(
  tx: DbTransaction,
  context: AccessContext,
  concessionId: string,
  status: "rejected" | "cancelled",
  note: string | null = null,
): Promise<void> {
  const row = await lockConcession(tx, context, concessionId);
  if (row.status !== "proposed") throw new ConcessionError("state");
  await tx
    .update(fc)
    .set(
      status === "rejected"
        ? {
            status,
            decidedByUserId: context.userId,
            decidedAt: new Date(),
            decisionNote: note,
          }
        : { status },
    )
    .where(eq(fc.id, row.id));
  await writeAuditLog(tx, {
    ...auditBase(context),
    action: `fee_concession.${status}`,
    resourceType: "fee_concession",
    resourceId: row.id,
    reason: note,
  });
}

/** Links a proposed concession to the approval request that will decide it. */
export async function linkConcessionRequestTx(
  tx: DbTransaction,
  concessionId: string,
  requestId: string,
): Promise<void> {
  await tx
    .update(fc)
    .set({ approvalRequestId: requestId })
    .where(eq(fc.id, concessionId));
}

/**
 * Ends an approved concession (`fees.propose` or `fees.configure`, reason). Invoices generated from now on leave it
 * out; invoices already made keep their line. Ending twice changes nothing. Audited.
 */
export async function endConcession(
  db: Database,
  context: AccessContext,
  input: { concessionId: string; reason: string },
): Promise<{ status: "ended" | "already_ended" }> {
  if (!canProposeConcession(context)) throw new AccessDeniedError();
  const id = idSchema.safeParse(input.concessionId);
  if (!id.success) throw new FinanceNotFoundError("concession");
  const reason = z
    .string()
    .trim()
    .min(3, "Give a reason of at least 3 characters.")
    .max(500)
    .parse(input.reason);
  return db.transaction(async (tx) => {
    const row = await lockConcession(tx, context, id.data);
    if (row.status === "ended") return { status: "already_ended" as const };
    if (row.status !== "approved") throw new ConcessionError("state");
    await tx
      .update(fc)
      .set({
        status: "ended",
        endedAt: new Date(),
        endedByUserId: context.userId,
        endReason: reason,
      })
      .where(eq(fc.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "fee_concession.ended",
      resourceType: "fee_concession",
      resourceId: row.id,
      reason,
    });
    return { status: "ended" as const };
  });
}

// ---------------------------------------------------------------- reading

export type ConcessionView = {
  id: string;
  feeAccountId: string;
  studentName: string;
  typeName: string;
  category: ConcessionCategory;
  feeHeadName: string;
  basis: ConcessionBasis;
  percentBp: number | null;
  amountPaise: number | null;
  fromMonth: string;
  toMonth: string | null;
  reason: string;
  status: ConcessionStatus;
  proposedByUserId: string;
  proposedByName: string;
  decidedByName: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  approvalRequestId: string | null;
  ended: { at: Date; byName: string; reason: string } | null;
  createdAt: Date;
};

async function selectConcessions(
  db: Database,
  context: AccessContext,
  where: SQL | undefined,
): Promise<ConcessionView[]> {
  assertCan(context, "fees.read");
  const proposer = alias(schema.users, "proposer");
  const decider = alias(schema.users, "decider");
  const ender = alias(schema.users, "ender");
  const fa = schema.feeAccounts;
  const en = schema.studentEnrollments;
  const st = schema.students;
  const h = schema.feeHeads;
  const rows = await db
    .select({
      c: fc,
      studentName: st.fullName,
      typeName: ct.name,
      category: ct.category,
      feeHeadName: h.name,
      proposedByName: proposer.name,
      decidedByName: decider.name,
      endedByName: ender.name,
    })
    .from(fc)
    .innerJoin(
      fa,
      and(eq(fa.tenantId, fc.tenantId), eq(fa.id, fc.feeAccountId)),
    )
    .innerJoin(
      en,
      and(eq(en.tenantId, fa.tenantId), eq(en.id, fa.enrollmentId)),
    )
    .innerJoin(st, and(eq(st.tenantId, en.tenantId), eq(st.id, en.studentId)))
    .innerJoin(ct, and(eq(ct.tenantId, fc.tenantId), eq(ct.id, fc.typeId)))
    .innerJoin(h, and(eq(h.tenantId, fc.tenantId), eq(h.id, fc.feeHeadId)))
    .innerJoin(proposer, eq(proposer.id, fc.proposedByUserId))
    .leftJoin(decider, eq(decider.id, fc.decidedByUserId))
    .leftJoin(ender, eq(ender.id, fc.endedByUserId))
    .where(
      and(
        eq(fc.tenantId, context.tenantId),
        branchVisibility(context, fc.branchId),
        where,
      ),
    )
    .orderBy(
      sql`(${fc.status} in ('proposed', 'approved')) desc`,
      desc(fc.createdAt),
    )
    .limit(500);
  return rows.map(({ c, ...r }) => ({
    id: c.id,
    feeAccountId: c.feeAccountId,
    studentName: r.studentName,
    typeName: r.typeName,
    category: r.category as ConcessionCategory,
    feeHeadName: r.feeHeadName,
    basis: c.basis,
    percentBp: c.percentBp,
    amountPaise: c.amountPaise,
    fromMonth: c.fromMonth.slice(0, 7),
    toMonth: c.toMonth ? c.toMonth.slice(0, 7) : null,
    reason: c.reason,
    status: c.status,
    proposedByUserId: c.proposedByUserId,
    proposedByName: r.proposedByName,
    decidedByName: r.decidedByName,
    decidedAt: c.decidedAt,
    decisionNote: c.decisionNote,
    approvalRequestId: c.approvalRequestId,
    ended: c.endedAt
      ? {
          at: c.endedAt,
          byName: r.endedByName ?? "",
          reason: c.endReason ?? "",
        }
      : null,
    createdAt: c.createdAt,
  }));
}

export async function listConcessionsForAccount(
  db: Database,
  context: AccessContext,
  feeAccountId: string,
): Promise<ConcessionView[]> {
  if (!idSchema.safeParse(feeAccountId).success) return [];
  return selectConcessions(db, context, eq(fc.feeAccountId, feeAccountId));
}

export async function listConcessions(
  db: Database,
  context: AccessContext,
  filter: { status?: ConcessionStatus } = {},
): Promise<ConcessionView[]> {
  return selectConcessions(
    db,
    context,
    filter.status ? eq(fc.status, filter.status) : undefined,
  );
}

// ---------------------------------------------------------------- invoices

export type ConcessionRule = {
  id: string;
  feeHeadId: string;
  typeName: string;
  basis: ConcessionBasis;
  percentBp: number | null;
  amountPaise: number | null;
};
export type ConcessionLine = {
  concessionId: string;
  feeHeadId: string;
  description: string;
  /** Negative. */
  amountPaise: number;
};

/**
 * The concession lines for an invoice's charges (pure). For each head, concessions apply in the order given, each
 * capped at what is left of the head's charge, so a head never goes below zero. A percentage rounds down to the paisa.
 */
export function concessionLines(
  charges: { feeHeadId: string; amountPaise: number }[],
  rules: ConcessionRule[],
): ConcessionLine[] {
  const lines: ConcessionLine[] = [];
  for (const charge of charges) {
    let left = charge.amountPaise;
    for (const rule of rules.filter((r) => r.feeHeadId === charge.feeHeadId)) {
      if (left <= 0) break;
      const wanted =
        rule.basis === "percent"
          ? Math.floor((charge.amountPaise * (rule.percentBp ?? 0)) / 10000)
          : (rule.amountPaise ?? 0);
      const off = Math.min(wanted, left);
      if (off <= 0) continue;
      left = addPaise(left, -off);
      lines.push({
        concessionId: rule.id,
        feeHeadId: charge.feeHeadId,
        description: `Concession: ${rule.typeName}`.slice(0, 100),
        amountPaise: -off,
      });
    }
  }
  return lines;
}

/** Approved concessions of these accounts that cover a month. `lock` holds them still for an invoice transaction. */
export async function concessionRulesFor(
  db: DbExecutor,
  tenantId: string,
  feeAccountIds: string[],
  periodMonth: string,
  lock: boolean,
): Promise<(ConcessionRule & { feeAccountId: string })[]> {
  const query = db
    .select({
      id: fc.id,
      feeAccountId: fc.feeAccountId,
      feeHeadId: fc.feeHeadId,
      typeName: ct.name,
      basis: fc.basis,
      percentBp: fc.percentBp,
      amountPaise: fc.amountPaise,
    })
    .from(fc)
    .innerJoin(ct, and(eq(ct.tenantId, fc.tenantId), eq(ct.id, fc.typeId)))
    .where(
      and(
        eq(fc.tenantId, tenantId),
        inArray(fc.feeAccountId, feeAccountIds),
        eq(fc.status, "approved"),
        sql`${fc.fromMonth} <= ${periodMonth}::date`,
        sql`(${fc.toMonth} is null or ${fc.toMonth} >= ${periodMonth}::date)`,
      ),
    )
    .orderBy(asc(fc.decidedAt), asc(fc.id));
  const rows = await (lock ? query.for("share", { of: fc }) : query);
  return rows.map((r) => ({ ...r, basis: r.basis as ConcessionBasis }));
}
