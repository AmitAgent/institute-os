import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { groupsOfEnrollments } from "@/modules/student-portal/me";
import {
  timetableForGroups,
  type TimetablePeriod,
} from "@/modules/student-portal/timetable";
import {
  classChangesForGroups,
  type ClassChange,
} from "@/modules/student-portal/cover";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type {
  EnrollmentStatus,
  GuardianAccessArea,
  GuardianRelationship,
} from "@/lib/db/schema";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { listStudentsGuardianMayAccess } from "@/modules/students/access";
import {
  adjustedSql,
  cancelledSql,
  liveAllocationSql,
  reversedPaymentSql,
} from "@/modules/finance/ledger";
import { todayInInstitute } from "@/modules/finance/invoices";

/**
 * THE child access layer of the parent portal (Phase 19A.2, ADR-0025). Every parent page reads student data
 * through these functions and nothing else (a unit test enforces it).
 *
 * Who the parent is comes only from the session: the signed-in account's membership of this institute
 * (`context.membershipId`) -> the guardian row that points at it (`guardians.membership_id`, 19A.1). Which children
 * comes only from that guardian's VERIFIED, ACTIVE links (`listStudentsGuardianMayAccess`), worked out again on every
 * request. A student id from the browser is only ever used to pick from that list; an id that is not in it, from
 * another family or institute, or malformed, gets exactly the same answer: null.
 *
 * Within a child, only enrollments staff left visible to guardians are shown, and fee details only when the link's
 * permitted areas include "fees".
 */
const st = schema.students;
const en = schema.studentEnrollments;
const bp = schema.branchPrograms;
const br = schema.branches;
const pr = schema.programs;

const idSchema = z.uuid();

/** The guardian this signed-in account is, in this institute, or null (a staff member, a removed link, ...). */
export async function myGuardianId(
  db: Database,
  context: AccessContext,
): Promise<string | null> {
  assertCan(context, "portal.parent.access");
  const [row] = await db
    .select({ id: schema.guardians.id })
    .from(schema.guardians)
    .where(
      and(
        eq(schema.guardians.tenantId, context.tenantId),
        eq(schema.guardians.membershipId, context.membershipId),
      ),
    );
  return row?.id ?? null;
}

type Grant = {
  studentId: string;
  relationshipType: GuardianRelationship;
  permittedAccess: GuardianAccessArea[];
};

async function myGrants(
  db: Database,
  context: AccessContext,
): Promise<Grant[]> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return [];
  return listStudentsGuardianMayAccess(db, {
    tenantId: context.tenantId,
    guardianId,
  });
}

export type ChildSummary = {
  studentId: string;
  fullName: string;
  relationshipType: GuardianRelationship;
  permittedAccess: GuardianAccessArea[];
};

/** The children this parent may see right now, by name. */
export async function listMyChildren(
  db: Database,
  context: AccessContext,
): Promise<ChildSummary[]> {
  const grants = await myGrants(db, context);
  if (grants.length === 0) return [];
  const rows = await db
    .select({ id: st.id, fullName: st.fullName })
    .from(st)
    .where(
      and(
        eq(st.tenantId, context.tenantId),
        inArray(
          st.id,
          grants.map((g) => g.studentId),
        ),
      ),
    )
    .orderBy(asc(st.fullName));
  const byId = new Map(grants.map((g) => [g.studentId, g]));
  return rows.map((row) => ({
    studentId: row.id,
    fullName: row.fullName,
    relationshipType: byId.get(row.id)!.relationshipType,
    permittedAccess: byId.get(row.id)!.permittedAccess,
  }));
}

export type ChildEnrollment = {
  enrollmentId: string;
  branchName: string;
  programName: string;
  status: EnrollmentStatus;
  since: Date;
};

export type ChildProfile = ChildSummary & {
  admissionNumber: string | null;
  dateOfBirth: string | null;
  enrollments: ChildEnrollment[];
};

/** One child's profile and visible enrollments, or null for anything this parent may not see. */
export async function getMyChild(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<ChildProfile | null> {
  const id = idSchema.safeParse(studentId);
  const grants = await myGrants(db, context);
  if (!id.success) return null;
  const grant = grants.find((g) => g.studentId === id.data);
  if (!grant) return null;
  const [student] = await db
    .select({
      fullName: st.fullName,
      admissionNumber: st.admissionNumber,
      dateOfBirth: st.dateOfBirth,
    })
    .from(st)
    .where(and(eq(st.tenantId, context.tenantId), eq(st.id, grant.studentId)));
  if (!student) return null;
  return {
    studentId: grant.studentId,
    relationshipType: grant.relationshipType,
    permittedAccess: grant.permittedAccess,
    ...student,
    enrollments: await visibleEnrollments(db, context, grant.studentId),
  };
}

async function visibleEnrollments(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<ChildEnrollment[]> {
  const rows = await db
    .select({
      enrollmentId: en.id,
      branchName: br.name,
      programName: pr.name,
      status: en.status,
      since: en.activatedAt,
    })
    .from(en)
    .innerJoin(
      bp,
      and(eq(bp.tenantId, en.tenantId), eq(bp.id, en.branchProgramId)),
    )
    .innerJoin(br, and(eq(br.tenantId, en.tenantId), eq(br.id, en.branchId)))
    .innerJoin(pr, and(eq(pr.tenantId, bp.tenantId), eq(pr.id, bp.programId)))
    .where(
      and(
        eq(en.tenantId, context.tenantId),
        eq(en.studentId, studentId),
        eq(en.visibleToGuardians, true),
      ),
    )
    .orderBy(desc(en.activatedAt));
  return rows.map((r) => ({ ...r, status: r.status as EnrollmentStatus }));
}

export const PARENT_INVOICE_LIMIT = 24;

export type ChildInvoice = {
  invoiceId: string;
  invoiceNumber: string;
  period: string;
  dueOn: string;
  totalPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  overdue: boolean;
};

export type ChildFees = {
  asOf: string;
  enrollments: {
    enrollmentId: string;
    branchName: string;
    programName: string;
    outstandingPaise: number;
    overduePaise: number;
    /** The most recent invoices, newest first, cancelled ones left out. */
    invoices: ChildInvoice[];
    /** What "pay everything overdue" pays: oldest first, however old, at most 50 (one payment's limit). */
    overdueInvoices: ChildInvoice[];
  }[];
};

const toPaise = (value: unknown) => {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n)) throw new RangeError("amount out of range");
  return n;
};

/**
 * Fee status per visible enrollment, or null when this parent may not see the child or the link does not include
 * fees. Built from the same rules as the staff screens: cancelled invoices count for nothing, reversed allocations
 * are not payments.
 */
export async function getMyChildFees(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<ChildFees | null> {
  const child = await getMyChild(db, context, studentId);
  if (!child || !child.permittedAccess.includes("fees")) return null;
  const asOf = await todayInInstitute(db, context.tenantId);
  const inv = schema.feeInvoices;
  const item = schema.feeInvoiceItems;
  const alloc = schema.paymentAllocations;
  const fa = schema.feeAccounts;
  const enrollments: ChildFees["enrollments"] = [];
  for (const enrollment of child.enrollments) {
    const rows = await db
      .select({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        periodMonth: inv.periodMonth,
        dueOn: inv.dueOn,
        total: sql<string>`(select coalesce(sum(${item.amountPaise}), 0) from ${item} where ${item.tenantId} = ${inv.tenantId} and ${item.invoiceId} = ${inv.id})::text`,
        paid: sql<string>`((select coalesce(sum(${alloc.amountPaise}), 0) from ${alloc} where ${alloc.tenantId} = ${inv.tenantId} and ${alloc.invoiceId} = ${inv.id} and ${liveAllocationSql()}) + ${adjustedSql(inv.tenantId, inv.id)})::text`,
      })
      .from(inv)
      .innerJoin(
        fa,
        and(eq(fa.tenantId, inv.tenantId), eq(fa.id, inv.feeAccountId)),
      )
      .where(
        and(
          eq(inv.tenantId, context.tenantId),
          eq(fa.enrollmentId, enrollment.enrollmentId),
          sql`not ${cancelledSql(inv.tenantId, inv.id)}`,
        ),
      )
      .orderBy(desc(inv.periodMonth), desc(inv.invoiceNumber));
    const invoices = rows.map((r) => {
      const totalPaise = toPaise(r.total);
      const paidPaise = toPaise(r.paid);
      const outstandingPaise = totalPaise - paidPaise;
      return {
        invoiceId: r.invoiceId,
        invoiceNumber: r.invoiceNumber,
        period: r.periodMonth.slice(0, 7),
        dueOn: r.dueOn,
        totalPaise,
        paidPaise,
        outstandingPaise,
        overdue: outstandingPaise > 0 && r.dueOn < asOf,
      };
    });
    enrollments.push({
      enrollmentId: enrollment.enrollmentId,
      branchName: enrollment.branchName,
      programName: enrollment.programName,
      outstandingPaise: invoices.reduce((s, i) => s + i.outstandingPaise, 0),
      overduePaise: invoices
        .filter((i) => i.overdue)
        .reduce((s, i) => s + i.outstandingPaise, 0),
      invoices: invoices.slice(0, PARENT_INVOICE_LIMIT),
      overdueInvoices: invoices
        .filter((i) => i.overdue)
        .reverse()
        .slice(0, 50),
    });
  }
  return { asOf, enrollments };
}

export type ChildReceipt = {
  paymentId: string;
  receiptNumber: string;
  receivedOn: string;
  amountPaise: number;
  programName: string;
  /** The payment was reversed; the receipt is kept and marked void. */
  void: boolean;
};

export const PARENT_RECEIPT_LIMIT = 50;

/**
 * Receipts for payments on this child's VISIBLE enrollments, newest first, or null when the parent may not see the
 * child or the link does not include fees. This list is also the permission check for downloading one.
 */
export async function listMyChildReceipts(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<ChildReceipt[] | null> {
  const child = await getMyChild(db, context, studentId);
  if (!child || !child.permittedAccess.includes("fees")) return null;
  const enrollmentIds = child.enrollments.map((e) => e.enrollmentId);
  if (enrollmentIds.length === 0) return [];
  const pay = schema.payments;
  const rc = schema.receipts;
  const fa = schema.feeAccounts;
  const rows = await db
    .select({
      paymentId: pay.id,
      receiptNumber: rc.receiptNumber,
      receivedOn: pay.receivedOn,
      amountPaise: pay.amountPaise,
      enrollmentId: fa.enrollmentId,
      void: sql<boolean>`${reversedPaymentSql(pay.tenantId, pay.id)}`,
    })
    .from(pay)
    .innerJoin(rc, and(eq(rc.tenantId, pay.tenantId), eq(rc.paymentId, pay.id)))
    .innerJoin(
      fa,
      and(eq(fa.tenantId, pay.tenantId), eq(fa.id, pay.feeAccountId)),
    )
    .where(
      and(
        eq(pay.tenantId, context.tenantId),
        eq(pay.studentId, child.studentId),
        inArray(fa.enrollmentId, enrollmentIds),
      ),
    )
    .orderBy(desc(pay.receivedOn), desc(rc.receiptNumber))
    .limit(PARENT_RECEIPT_LIMIT);
  const programOf = new Map(
    child.enrollments.map((e) => [e.enrollmentId, e.programName]),
  );
  return rows.map(({ enrollmentId, ...row }) => ({
    ...row,
    programName: programOf.get(enrollmentId) ?? "",
  }));
}

/**
 * A child's weekly timetable for the parent portal (Phase 47): young students use a guardian's login and choose the
 * child. Only a child this parent may see, through the enrollments visible to guardians.
 */
export async function getMyChildTimetable(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<{
  fullName: string;
  periods: TimetablePeriod[];
  changes: ClassChange[];
} | null> {
  const child = await getMyChild(db, context, studentId);
  if (!child) return null;
  const groups = await groupsOfEnrollments(
    db,
    context.tenantId,
    child.enrollments
      .filter((e) => e.status === "active")
      .map((e) => e.enrollmentId),
  );
  return {
    fullName: child.fullName,
    periods: await timetableForGroups(db, context.tenantId, groups),
    changes: await classChangesForGroups(db, context.tenantId, groups),
  };
}
