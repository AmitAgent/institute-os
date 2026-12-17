import { and, asc, desc, eq, inArray, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  FAMILY_REQUEST_CATEGORIES,
  FAMILY_REQUEST_KINDS,
  FAMILY_REQUEST_PRIORITIES,
  type FamilyRequestCategory,
  type FamilyRequestKind,
  type FamilyRequestPriority,
  type FamilyRequestStatus,
} from "@/lib/db/schema/family-desk";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import {
  assertCan,
  can,
  canAccessBranch,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { listMyChildren, myGuardianId } from "@/modules/parent-portal/children";
import { assignableStaff } from "@/modules/tasks-approvals/tasks";

/**
 * Family requests: complaints, queries and meeting requests (Phase 46, ADR-0053).
 *
 * - A parent raises one from the portal about themselves or one of THEIR children (verified links only) and sees only
 *   their own, without staff's internal notes. Staff (`complaints.manage`) can raise one for a family too.
 * - Staff with `complaints.read` see requests in their branches (a request's branch is the child's; one without a
 *   branch is seen only with all-branch scope). `complaints.manage` assigns, prioritises, answers and resolves.
 * - Every request has a due time from its priority. Past it and not resolved, it is overdue and escalated to the owner.
 * - The family's words never change; messages are history (triggers).
 */
const fr = schema.familyRequests;
const msg = schema.familyRequestMessages;

/** How long each priority may stay unresolved. */
export const RESPONSE_HOURS: Record<FamilyRequestPriority, number> = {
  urgent: 24,
  high: 48,
  normal: 72,
  low: 168,
};

export class FamilyRequestError extends Error {
  constructor(
    readonly reason:
      "not_found" | "child" | "closed" | "assignee" | "no_guardian",
  ) {
    super(
      {
        not_found: "That request was not found.",
        child: "Choose one of your children, or none.",
        closed: "This request is closed.",
        assignee: "Choose a staff member who works in this request's branch.",
        no_guardian: "This sign-in is not a parent of this institute.",
      }[reason],
    );
    this.name = "FamilyRequestError";
  }
}

const text = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .min(min, message)
    .max(max, `Use at most ${max} characters.`);

const requestSchema = z.object({
  kind: z.enum(FAMILY_REQUEST_KINDS, "Choose complaint, query or meeting."),
  category: z.enum(FAMILY_REQUEST_CATEGORIES, "Choose what it is about."),
  studentId: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.uuid().optional(),
  ),
  subject: text(3, 150, "Give it a short subject."),
  body: text(3, 3000, "Say a little more."),
});
export type FamilyRequestInput = z.input<typeof requestSchema>;

/** The child's branch (their newest active enrollment), or null. */
async function branchOfStudent(
  db: DbExecutor,
  tenantId: string,
  studentId: string | null,
) {
  if (!studentId) return null;
  const en = schema.studentEnrollments;
  const [row] = await db
    .select({ branchId: en.branchId })
    .from(en)
    .where(
      and(
        eq(en.tenantId, tenantId),
        eq(en.studentId, studentId),
        eq(en.status, "active"),
      ),
    )
    .orderBy(desc(en.createdAt))
    .limit(1);
  return row?.branchId ?? null;
}

async function insertRequest(
  db: Database,
  context: AccessContext,
  values: {
    guardianId: string;
    studentId: string | null;
    kind: FamilyRequestKind;
    category: FamilyRequestCategory;
    priority: FamilyRequestPriority;
    subject: string;
    body: string;
    fromPortal: boolean;
  },
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const branchId = await branchOfStudent(
      tx,
      context.tenantId,
      values.studentId,
    );
    const [row] = await tx
      .insert(fr)
      .values({
        tenantId: context.tenantId,
        ...values,
        branchId,
        dueAt: new Date(
          Date.now() + RESPONSE_HOURS[values.priority] * 3_600_000,
        ),
        raisedByUserId: context.userId,
      })
      .returning({ id: fr.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "family_request.raised",
      resourceType: "family_request",
      resourceId: row!.id,
      newValues: {
        kind: values.kind,
        category: values.category,
        priority: values.priority,
        fromPortal: values.fromPortal,
      },
    });
    return row!;
  });
}

// ---------------------------------------------------------------- parents

/** A parent raises a request about themselves or one of their own children. */
export async function raiseMyRequest(
  db: Database,
  context: AccessContext,
  input: FamilyRequestInput,
): Promise<{ id: string }> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) throw new FamilyRequestError("no_guardian");
  const data = requestSchema.parse(input);
  if (data.studentId) {
    const mine = await listMyChildren(db, context);
    if (!mine.some((c) => c.studentId === data.studentId))
      throw new FamilyRequestError("child");
  }
  return insertRequest(db, context, {
    guardianId,
    studentId: data.studentId ?? null,
    kind: data.kind,
    category: data.category,
    priority: data.kind === "complaint" ? "high" : "normal",
    subject: data.subject,
    body: data.body,
    fromPortal: true,
  });
}

export type FamilyRequestSummary = {
  id: string;
  kind: FamilyRequestKind;
  category: FamilyRequestCategory;
  priority: FamilyRequestPriority;
  status: FamilyRequestStatus;
  subject: string;
  guardianId: string;
  guardianName: string;
  studentName: string | null;
  assignedName: string | null;
  dueAt: Date;
  overdue: boolean;
  createdAt: Date;
};

const summaryColumns = {
  id: fr.id,
  kind: fr.kind,
  category: fr.category,
  priority: fr.priority,
  status: fr.status,
  subject: fr.subject,
  guardianId: fr.guardianId,
  guardianName: schema.guardians.fullName,
  studentName: schema.students.fullName,
  assignedName: sql<
    string | null
  >`(select u.name from tenant_memberships m join users u on u.id = m.user_id
    where m.tenant_id = ${fr.tenantId} and m.id = ${fr.assignedMembershipId})`,
  dueAt: fr.dueAt,
  createdAt: fr.createdAt,
};

function summaries(
  rows: Omit<FamilyRequestSummary, "overdue">[],
): FamilyRequestSummary[] {
  const now = Date.now();
  return rows.map((r) => ({
    ...r,
    overdue:
      (r.status === "open" || r.status === "in_progress") &&
      r.dueAt.getTime() < now,
  }));
}

async function selectSummaries(
  db: Database,
  where: SQL | undefined,
  limit = 300,
) {
  const rows = await db
    .select(summaryColumns)
    .from(fr)
    .innerJoin(
      schema.guardians,
      and(
        eq(schema.guardians.tenantId, fr.tenantId),
        eq(schema.guardians.id, fr.guardianId),
      ),
    )
    .leftJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, fr.tenantId),
        eq(schema.students.id, fr.studentId),
      ),
    )
    .where(where)
    .orderBy(sql`(${fr.status} in ('open', 'in_progress')) desc`, asc(fr.dueAt))
    .limit(limit);
  return summaries(rows as Omit<FamilyRequestSummary, "overdue">[]);
}

export async function listMyRequests(
  db: Database,
  context: AccessContext,
): Promise<FamilyRequestSummary[]> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return [];
  return selectSummaries(
    db,
    and(eq(fr.tenantId, context.tenantId), eq(fr.guardianId, guardianId)),
  );
}

export type RequestMessage = {
  id: string;
  authorName: string;
  fromFamily: boolean;
  internal: boolean;
  body: string;
  createdAt: Date;
};

export type FamilyRequestDetail = FamilyRequestSummary & {
  body: string;
  branchId: string | null;
  assignedMembershipId: string | null;
  resolution: string | null;
  resolvedAt: Date | null;
  fromPortal: boolean;
  messages: RequestMessage[];
};

async function detail(
  db: Database,
  context: AccessContext,
  requestId: string,
  includeInternal: boolean,
): Promise<FamilyRequestDetail | null> {
  if (!z.uuid().safeParse(requestId).success) return null;
  const [row] = await db
    .select({
      ...summaryColumns,
      body: fr.body,
      branchId: fr.branchId,
      assignedMembershipId: fr.assignedMembershipId,
      resolution: fr.resolution,
      resolvedAt: fr.resolvedAt,
      fromPortal: fr.fromPortal,
    })
    .from(fr)
    .innerJoin(
      schema.guardians,
      and(
        eq(schema.guardians.tenantId, fr.tenantId),
        eq(schema.guardians.id, fr.guardianId),
      ),
    )
    .leftJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, fr.tenantId),
        eq(schema.students.id, fr.studentId),
      ),
    )
    .where(and(eq(fr.tenantId, context.tenantId), eq(fr.id, requestId)));
  if (!row) return null;
  const messages = await db
    .select({
      id: msg.id,
      authorName: schema.users.name,
      fromFamily: msg.fromFamily,
      internal: msg.internal,
      body: msg.body,
      createdAt: msg.createdAt,
    })
    .from(msg)
    .innerJoin(schema.users, eq(schema.users.id, msg.authorUserId))
    .where(
      and(
        eq(msg.tenantId, context.tenantId),
        eq(msg.requestId, row.id),
        includeInternal ? undefined : eq(msg.internal, false),
      ),
    )
    .orderBy(asc(msg.createdAt));
  const [summary] = summaries([row as Omit<FamilyRequestSummary, "overdue">]);
  return {
    ...summary!,
    body: row.body,
    branchId: row.branchId,
    assignedMembershipId: row.assignedMembershipId,
    resolution: row.resolution,
    resolvedAt: row.resolvedAt,
    fromPortal: row.fromPortal,
    messages,
  };
}

/** One of my requests with its history (never internal notes), or null for anything that is not mine. */
export async function getMyRequest(
  db: Database,
  context: AccessContext,
  requestId: string,
): Promise<FamilyRequestDetail | null> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return null;
  const found = await detail(db, context, requestId, false);
  if (!found || found.guardianId !== guardianId) return null;
  return { ...found, assignedMembershipId: null };
}

/** A parent replies to their own request. A reply to a resolved request reopens it. */
export async function replyToMyRequest(
  db: Database,
  context: AccessContext,
  input: { requestId: string; body: string },
): Promise<void> {
  const body = text(1, 3000, "Write a reply.").parse(input.body);
  const found = await getMyRequest(db, context, input.requestId);
  if (!found) throw new FamilyRequestError("not_found");
  if (found.status === "closed") throw new FamilyRequestError("closed");
  await db.transaction(async (tx) => {
    await tx.insert(msg).values({
      tenantId: context.tenantId,
      requestId: found.id,
      authorUserId: context.userId,
      fromFamily: true,
      body,
    });
    if (found.status === "resolved")
      await tx
        .update(fr)
        .set({
          status: "open",
          resolution: null,
          resolvedAt: null,
          resolvedByUserId: null,
        })
        .where(eq(fr.id, found.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "family_request.family_replied",
      resourceType: "family_request",
      resourceId: found.id,
      newValues: { reopened: found.status === "resolved" },
    });
  });
}

// ---------------------------------------------------------------- staff

function visible(context: AccessContext, branchId: string | null): boolean {
  return (
    hasAllBranches(context) ||
    (branchId !== null && canAccessBranch(context, branchId))
  );
}

function scopeSql(context: AccessContext): SQL | undefined {
  const scope = context.branchScope;
  if (scope.kind === "all") return undefined;
  if (scope.branchIds.size === 0) return sql`false`;
  return inArray(fr.branchId, [...scope.branchIds]);
}

/** Requests in my branches (`complaints.read`), open first by due time. */
export async function listFamilyRequests(
  db: Database,
  context: AccessContext,
  filter: {
    status?: FamilyRequestStatus;
    overdueOnly?: boolean;
    guardianId?: string;
    mine?: boolean;
  } = {},
): Promise<FamilyRequestSummary[]> {
  assertCan(context, "complaints.read");
  return selectSummaries(
    db,
    and(
      eq(fr.tenantId, context.tenantId),
      scopeSql(context),
      filter.status ? eq(fr.status, filter.status) : undefined,
      filter.overdueOnly
        ? and(
            inArray(fr.status, ["open", "in_progress"]),
            lt(fr.dueAt, new Date()),
          )
        : undefined,
      filter.guardianId && z.uuid().safeParse(filter.guardianId).success
        ? eq(fr.guardianId, filter.guardianId)
        : undefined,
      filter.mine
        ? eq(fr.assignedMembershipId, context.membershipId)
        : undefined,
    ),
  );
}

/** One request with its whole history, internal notes included (`complaints.read`, its branch). */
export async function getFamilyRequest(
  db: Database,
  context: AccessContext,
  requestId: string,
): Promise<
  | (FamilyRequestDetail & {
      assignable: { membershipId: string; name: string }[];
    })
  | null
> {
  assertCan(context, "complaints.read");
  const found = await detail(db, context, requestId, true);
  if (!found || !visible(context, found.branchId)) return null;
  return {
    ...found,
    assignable: can(context, "complaints.manage")
      ? await assignableStaff(db, context.tenantId, found.branchId)
      : [],
  };
}

/** Staff raise a request for a family (a phone call, a visit). */
export async function raiseRequestForFamily(
  db: Database,
  context: AccessContext,
  input: FamilyRequestInput & { guardianId: string; priority?: string },
): Promise<{ id: string }> {
  assertCan(context, "complaints.manage");
  const data = requestSchema.parse(input);
  const priority = z
    .enum(FAMILY_REQUEST_PRIORITIES)
    .catch("normal")
    .parse(input.priority);
  if (!z.uuid().safeParse(input.guardianId).success)
    throw new FamilyRequestError("not_found");
  const gl = schema.studentGuardians;
  const [guardian] = await db
    .select({ id: schema.guardians.id })
    .from(schema.guardians)
    .where(
      and(
        eq(schema.guardians.tenantId, context.tenantId),
        eq(schema.guardians.id, input.guardianId),
      ),
    );
  if (!guardian) throw new FamilyRequestError("not_found");
  if (data.studentId) {
    const [link] = await db
      .select({ id: gl.id })
      .from(gl)
      .where(
        and(
          eq(gl.tenantId, context.tenantId),
          eq(gl.guardianId, guardian.id),
          eq(gl.studentId, data.studentId),
          eq(gl.accessStatus, "active"),
        ),
      );
    if (!link) throw new FamilyRequestError("child");
  }
  const branchId = await branchOfStudent(
    db,
    context.tenantId,
    data.studentId ?? null,
  );
  if (!visible(context, branchId)) throw new FamilyRequestError("not_found");
  return insertRequest(db, context, {
    guardianId: guardian.id,
    studentId: data.studentId ?? null,
    kind: data.kind,
    category: data.category,
    priority,
    subject: data.subject,
    body: data.body,
    fromPortal: false,
  });
}

async function lockRequest(
  tx: DbExecutor,
  context: AccessContext,
  requestId: string,
) {
  if (!z.uuid().safeParse(requestId).success)
    throw new FamilyRequestError("not_found");
  const [row] = await tx
    .select()
    .from(fr)
    .where(and(eq(fr.tenantId, context.tenantId), eq(fr.id, requestId)))
    .for("update");
  if (!row || !visible(context, row.branchId))
    throw new FamilyRequestError("not_found");
  return row;
}

const updateSchema = z.object({
  requestId: z.uuid(),
  priority: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.enum(FAMILY_REQUEST_PRIORITIES).optional(),
  ),
  assignedMembershipId: z.preprocess(
    (v) => (v === "" ? null : v),
    z.uuid().nullable().optional(),
  ),
  status: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.enum(["open", "in_progress"]).optional(),
  ),
});

/** Assigns, reprioritises (its due time follows) or moves an open request to in progress (`complaints.manage`). */
export async function updateFamilyRequest(
  db: Database,
  context: AccessContext,
  input: z.input<typeof updateSchema>,
): Promise<void> {
  assertCan(context, "complaints.manage");
  const data = updateSchema.parse(input);
  await db.transaction(async (tx) => {
    const row = await lockRequest(tx, context, data.requestId);
    if (row.status === "closed" || row.status === "resolved")
      throw new FamilyRequestError("closed");
    if (data.assignedMembershipId) {
      const ok = await assignableStaff(
        tx,
        context.tenantId,
        row.branchId,
        data.assignedMembershipId,
      );
      if (ok.length === 0) throw new FamilyRequestError("assignee");
    }
    const priority = data.priority ?? row.priority;
    const set = {
      priority,
      dueAt: new Date(
        row.createdAt.getTime() + RESPONSE_HOURS[priority] * 3_600_000,
      ),
      assignedMembershipId:
        data.assignedMembershipId === undefined
          ? row.assignedMembershipId
          : data.assignedMembershipId,
      status: data.status ?? row.status,
    };
    await tx.update(fr).set(set).where(eq(fr.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "family_request.updated",
      resourceType: "family_request",
      resourceId: row.id,
      previousValues: {
        priority: row.priority,
        assignedMembershipId: row.assignedMembershipId,
        status: row.status,
      },
      newValues: {
        priority: set.priority,
        assignedMembershipId: set.assignedMembershipId,
        status: set.status,
      },
    });
  });
}

/** Staff answer the family, or add an internal note (`complaints.manage`). Answering moves an open request on. */
export async function replyToFamilyRequest(
  db: Database,
  context: AccessContext,
  input: { requestId: string; body: string; internal?: boolean },
): Promise<void> {
  assertCan(context, "complaints.manage");
  const body = text(1, 3000, "Write a reply.").parse(input.body);
  await db.transaction(async (tx) => {
    const row = await lockRequest(tx, context, input.requestId);
    if (row.status === "closed") throw new FamilyRequestError("closed");
    await tx.insert(msg).values({
      tenantId: context.tenantId,
      requestId: row.id,
      authorUserId: context.userId,
      fromFamily: false,
      internal: Boolean(input.internal),
      body,
    });
    if (!input.internal && row.status === "open")
      await tx
        .update(fr)
        .set({ status: "in_progress" })
        .where(eq(fr.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: input.internal
        ? "family_request.noted"
        : "family_request.answered",
      resourceType: "family_request",
      resourceId: row.id,
    });
  });
}

/** Resolves a request with what was done, or closes it for good (`complaints.manage`). Audited. */
export async function resolveFamilyRequest(
  db: Database,
  context: AccessContext,
  input: { requestId: string; resolution: string; close?: boolean },
): Promise<void> {
  assertCan(context, "complaints.manage");
  const resolution = text(3, 2000, "Say what was done.").parse(
    input.resolution,
  );
  await db.transaction(async (tx) => {
    const row = await lockRequest(tx, context, input.requestId);
    if (row.status === "closed") throw new FamilyRequestError("closed");
    const status = input.close ? "closed" : "resolved";
    await tx
      .update(fr)
      .set({
        status,
        resolution,
        resolvedAt: new Date(),
        resolvedByUserId: context.userId,
      })
      .where(eq(fr.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: `family_request.${status}`,
      resourceType: "family_request",
      resourceId: row.id,
    });
  });
}

/** Open requests past their due time in my branches: what is escalated to the owner. */
export async function listOverdueRequests(
  db: Database,
  context: AccessContext,
): Promise<FamilyRequestSummary[]> {
  return listFamilyRequests(db, context, { overdueOnly: true });
}
