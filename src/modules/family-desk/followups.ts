import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  ENQUIRY_ACTIVITY_KINDS,
  ENQUIRY_OUTCOMES,
  type EnquiryActivityKind,
  type EnquiryOutcome,
} from "@/lib/db/schema/family-desk";
import { writeAuditLog } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import {
  assertCan,
  canAccessBranch,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff/assignments";
import { assignableStaff } from "@/modules/tasks-approvals/tasks";

/**
 * Enquiry follow-ups (Phase 46, ADR-0053). Staff with `admissions.manage` give an enquiry an owner and a due date and
 * log calls, messages, visits and notes with their outcome; logging an activity with a next date moves the due date.
 * An open enquiry (new or contacted) past its due date is overdue and escalated to the owner (Command Centre).
 */
const fu = schema.enquiryFollowups;
const act = schema.enquiryActivities;
const enq = schema.admissionEnquiries;

export class FollowupError extends Error {
  constructor(readonly reason: "not_found" | "assignee") {
    super(
      {
        not_found: "That enquiry was not found.",
        assignee: "Choose a staff member who works in this enquiry's branch.",
      }[reason],
    );
    this.name = "FollowupError";
  }
}

const optionalDay = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.iso.date("Enter a date.").optional(),
);

async function enquiryInScope(
  db: Database | Parameters<Parameters<Database["transaction"]>[0]>[0],
  context: AccessContext,
  enquiryId: string,
) {
  if (!z.uuid().safeParse(enquiryId).success)
    throw new FollowupError("not_found");
  const [row] = await db
    .select({ id: enq.id, branchId: enq.branchId, status: enq.status })
    .from(enq)
    .where(and(eq(enq.tenantId, context.tenantId), eq(enq.id, enquiryId)));
  const visible =
    row &&
    (hasAllBranches(context) ||
      (row.branchId !== null && canAccessBranch(context, row.branchId)));
  if (!visible) throw new FollowupError("not_found");
  return row;
}

/** Sets who follows an enquiry up and by when (`admissions.manage`). Audited. */
export async function setEnquiryFollowup(
  db: Database,
  context: AccessContext,
  input: { enquiryId: string; assignedMembershipId?: string; dueOn?: string },
): Promise<void> {
  assertCan(context, "admissions.manage");
  const dueOn = optionalDay.parse(input.dueOn) ?? null;
  const assigned =
    input.assignedMembershipId && input.assignedMembershipId !== ""
      ? input.assignedMembershipId
      : null;
  await db.transaction(async (tx) => {
    const enquiry = await enquiryInScope(tx, context, input.enquiryId);
    if (assigned) {
      if (!z.uuid().safeParse(assigned).success)
        throw new FollowupError("assignee");
      const ok = await assignableStaff(
        tx,
        context.tenantId,
        enquiry.branchId,
        assigned,
      );
      if (ok.length === 0) throw new FollowupError("assignee");
    }
    await tx
      .insert(fu)
      .values({
        tenantId: context.tenantId,
        enquiryId: enquiry.id,
        assignedMembershipId: assigned,
        dueOn,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: [fu.tenantId, fu.enquiryId],
        set: {
          assignedMembershipId: assigned,
          dueOn,
          updatedByUserId: context.userId,
        },
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "admission_enquiry.followup_set",
      resourceType: "admission_enquiry",
      resourceId: enquiry.id,
      newValues: { assignedMembershipId: assigned, dueOn },
    });
  });
}

export const activitySchema = z.object({
  enquiryId: z.uuid(),
  kind: z.enum(ENQUIRY_ACTIVITY_KINDS, "Choose what happened."),
  outcome: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.enum(ENQUIRY_OUTCOMES).optional(),
  ),
  note: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(1000, "Use at most 1,000 characters.").optional(),
  ),
  nextFollowUpOn: optionalDay,
});

/**
 * Logs a call, message, visit or note (`admissions.manage`). A next date becomes the follow-up's due date; a first
 * contact moves a new enquiry to "contacted". Audited without the note's text.
 */
export async function logEnquiryActivity(
  db: Database,
  context: AccessContext,
  input: z.input<typeof activitySchema>,
): Promise<{ id: string }> {
  assertCan(context, "admissions.manage");
  const data = activitySchema.parse(input);
  if (!data.outcome && !data.note)
    throw new z.ZodError([
      {
        code: "custom",
        path: ["note"],
        message: "Choose an outcome or write a note.",
        input: "",
      },
    ]);
  return db.transaction(async (tx) => {
    const enquiry = await enquiryInScope(tx, context, data.enquiryId);
    const [row] = await tx
      .insert(act)
      .values({
        tenantId: context.tenantId,
        enquiryId: enquiry.id,
        kind: data.kind,
        outcome: data.outcome ?? null,
        note: data.note ?? null,
        nextFollowUpOn: data.nextFollowUpOn ?? null,
        byUserId: context.userId,
      })
      .returning({ id: act.id });
    if (data.nextFollowUpOn !== undefined)
      await tx
        .insert(fu)
        .values({
          tenantId: context.tenantId,
          enquiryId: enquiry.id,
          dueOn: data.nextFollowUpOn,
          updatedByUserId: context.userId,
        })
        .onConflictDoUpdate({
          target: [fu.tenantId, fu.enquiryId],
          set: { dueOn: data.nextFollowUpOn, updatedByUserId: context.userId },
        });
    if (enquiry.status === "new" && data.kind !== "note")
      await tx
        .update(enq)
        .set({ status: "contacted" })
        .where(eq(enq.id, enquiry.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "admission_enquiry.activity_logged",
      resourceType: "admission_enquiry",
      resourceId: enquiry.id,
      newValues: {
        kind: data.kind,
        outcome: data.outcome ?? null,
        nextFollowUpOn: data.nextFollowUpOn ?? null,
      },
    });
    return row!;
  });
}

export type EnquiryActivityView = {
  id: string;
  kind: EnquiryActivityKind;
  outcome: EnquiryOutcome | null;
  note: string | null;
  nextFollowUpOn: string | null;
  byName: string;
  createdAt: Date;
};

export type EnquiryFollowupView = {
  assignedMembershipId: string | null;
  assignedName: string | null;
  dueOn: string | null;
  overdue: boolean;
  activities: EnquiryActivityView[];
  assignable: { membershipId: string; name: string }[];
};

/** An enquiry's follow-up: owner, due date, overdue flag, activity history, and who may be assigned. */
export async function getEnquiryFollowup(
  db: Database,
  context: AccessContext,
  enquiryId: string,
): Promise<EnquiryFollowupView> {
  assertCan(context, "admissions.read");
  const enquiry = await enquiryInScope(db, context, enquiryId);
  const today = await institutionToday(db, context.tenantId);
  const [f] = await db
    .select({
      assignedMembershipId: fu.assignedMembershipId,
      dueOn: fu.dueOn,
      assignedName: sql<
        string | null
      >`(select u.name from tenant_memberships m join users u on u.id = m.user_id
        where m.tenant_id = ${fu.tenantId} and m.id = ${fu.assignedMembershipId})`,
    })
    .from(fu)
    .where(
      and(eq(fu.tenantId, context.tenantId), eq(fu.enquiryId, enquiry.id)),
    );
  const activities = await db
    .select({
      id: act.id,
      kind: act.kind,
      outcome: act.outcome,
      note: act.note,
      nextFollowUpOn: act.nextFollowUpOn,
      byName: schema.users.name,
      createdAt: act.createdAt,
    })
    .from(act)
    .innerJoin(schema.users, eq(schema.users.id, act.byUserId))
    .where(
      and(eq(act.tenantId, context.tenantId), eq(act.enquiryId, enquiry.id)),
    )
    .orderBy(desc(act.createdAt));
  const open = enquiry.status === "new" || enquiry.status === "contacted";
  return {
    assignedMembershipId: f?.assignedMembershipId ?? null,
    assignedName: f?.assignedName ?? null,
    dueOn: f?.dueOn ?? null,
    overdue: open && !!f?.dueOn && f.dueOn < today,
    activities: activities.map((a) => ({
      ...a,
      kind: a.kind as EnquiryActivityKind,
      outcome: (a.outcome as EnquiryOutcome | null) ?? null,
    })),
    assignable: await assignableStaff(db, context.tenantId, enquiry.branchId),
  };
}

export type DueFollowup = {
  enquiryId: string;
  childName: string;
  guardianName: string;
  dueOn: string;
  assignedName: string | null;
  overdue: boolean;
};

/** Open enquiries with a follow-up due today or earlier, oldest first (`admissions.read`, my branches). */
export async function listDueFollowups(
  db: Database,
  context: AccessContext,
  options: { overdueOnly?: boolean } = {},
): Promise<DueFollowup[]> {
  assertCan(context, "admissions.read");
  const today = await institutionToday(db, context.tenantId);
  const scope = context.branchScope;
  const branchFilter =
    scope.kind === "all"
      ? undefined
      : scope.branchIds.size === 0
        ? sql`false`
        : inArray(enq.branchId, [...scope.branchIds]);
  const rows = await db
    .select({
      enquiryId: enq.id,
      childName: enq.childName,
      guardianName: enq.guardianName,
      dueOn: fu.dueOn,
      assignedName: sql<
        string | null
      >`(select u.name from tenant_memberships m join users u on u.id = m.user_id
        where m.tenant_id = ${fu.tenantId} and m.id = ${fu.assignedMembershipId})`,
    })
    .from(fu)
    .innerJoin(
      enq,
      and(eq(enq.tenantId, fu.tenantId), eq(enq.id, fu.enquiryId)),
    )
    .where(
      and(
        eq(fu.tenantId, context.tenantId),
        inArray(enq.status, ["new", "contacted"]),
        options.overdueOnly
          ? lt(fu.dueOn, today)
          : sql`${fu.dueOn} <= ${today}::date`,
        branchFilter,
      ),
    )
    .orderBy(asc(fu.dueOn))
    .limit(200);
  return rows.map((r) => ({
    ...r,
    dueOn: r.dueOn!,
    overdue: r.dueOn! < today,
  }));
}
