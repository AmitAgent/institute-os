import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  DEFAULT_VISITOR_RETENTION_DAYS,
  VISIT_PURPOSES,
  type PickupOutcome,
  type VisitPurpose,
} from "@/lib/db/schema/gate";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { constraintOf } from "@/modules/finance/errors";
import {
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";
import { assertFeature, isFeatureEnabled } from "./feature-flags";

/**
 * Visitors and student pickup at the gate (Phase 77, ADR-0082).
 *
 * - Visitor log per branch; personal details are erased by the cron job after the institute's retention period.
 * - Authorised pickup people per student, added by the office (`pickups.manage`) or a verified guardian, revoked
 *   never deleted, optionally valid until a date.
 * - Release (`pickups.release`): only an active authorised person or a guardian with a verified, active link is
 *   accepted; anyone else is recorded as a refused attempt. The database checks the same rule again.
 */
export const GATE_FLAG = "operations.gate" as const;
const ve = schema.visitorEntries;
const ap = schema.authorisedPickups;
const pr = schema.pickupRecords;
const idSchema = z.uuid();

export class GateError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "input" | "state" = "input",
  ) {
    super(message);
    this.name = "GateError";
  }
}
const notFound = () => new GateError("Not found.", "not_found");

const audit = (
  db: DbExecutor,
  tenantId: string,
  userId: string,
  requestId: string | null,
  action: string,
  resourceType: string,
  resourceId: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db, {
    tenantId,
    actorUserId: userId,
    source: "app",
    action,
    resourceType,
    resourceId,
    newValues: values,
    requestId,
  });

/** The last 10 digits, so "+91 98765 43210" and "098765-43210" are the same number. */
export function tenDigitPhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  const last = digits.slice(-10);
  return /^[6-9]/.test(last) ? last : null;
}

// ------------------------------------------------------------------ visitors

export async function getVisitorRetention(
  db: DbExecutor,
  tenantId: string,
): Promise<number> {
  const [row] = await db
    .select({ days: schema.visitorSettings.retentionDays })
    .from(schema.visitorSettings)
    .where(eq(schema.visitorSettings.tenantId, tenantId));
  return row?.days ?? DEFAULT_VISITOR_RETENTION_DAYS;
}

export async function saveVisitorRetention(
  db: Database,
  context: AccessContext,
  days: unknown,
): Promise<void> {
  if (!can(context, "visitors.manage")) throw notFound();
  await assertFeature(db, context.tenantId, GATE_FLAG);
  const value = z.coerce
    .number()
    .int()
    .min(7, "At least 7 days.")
    .max(730, "At most 730 days.")
    .parse(days);
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.visitorSettings)
      .values({
        tenantId: context.tenantId,
        retentionDays: value,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: schema.visitorSettings.tenantId,
        set: {
          retentionDays: value,
          updatedByUserId: context.userId,
          updatedAt: new Date(),
        },
      });
    await audit(
      tx,
      context.tenantId,
      context.userId,
      context.requestId ?? null,
      "visitors.retention_set",
      "tenant",
      context.tenantId,
      { days: value },
    );
  });
}

export const visitorSchema = z.object({
  branchId: z.uuid("Choose a branch."),
  visitorName: z.string().trim().min(1, "Give the visitor's name.").max(120),
  phone: z.string().trim().max(20).default(""),
  purpose: z.enum(VISIT_PURPOSES, "Choose the purpose."),
  meetingWith: z.string().trim().max(120).default(""),
  note: z.string().trim().max(300).default(""),
  passNumber: z.string().trim().max(20).default(""),
});

export async function recordVisitor(
  db: Database,
  context: AccessContext,
  input: z.input<typeof visitorSchema>,
): Promise<{ id: string }> {
  if (!can(context, "visitors.record")) throw notFound();
  await assertFeature(db, context.tenantId, GATE_FLAG);
  const d = visitorSchema.parse(input);
  if (!canAccessBranch(context, d.branchId)) throw notFound();
  let phone: string | null = null;
  if (d.phone) {
    phone = tenDigitPhone(d.phone);
    if (!phone) throw new GateError("Enter a 10-digit mobile number.");
  }
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(ve)
        .values({
          tenantId: context.tenantId,
          branchId: d.branchId,
          purpose: d.purpose as VisitPurpose,
          visitorName: d.visitorName,
          phone,
          meetingWith: d.meetingWith || null,
          note: d.note || null,
          passNumber: d.passNumber || null,
          recordedByUserId: context.userId,
        })
        .returning({ id: ve.id });
      // The audit row holds no personal details, so erasing the entry erases them everywhere.
      await audit(
        tx,
        context.tenantId,
        context.userId,
        context.requestId ?? null,
        "visitor.entered",
        "visitor_entry",
        row!.id,
        { purpose: d.purpose },
      );
      return { id: row!.id };
    });
  } catch (error) {
    if (constraintOf(error) === "visitor_entries_branch_fk") throw notFound();
    throw error;
  }
}

export async function markVisitorLeft(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<void> {
  if (!can(context, "visitors.record")) throw notFound();
  await assertFeature(db, context.tenantId, GATE_FLAG);
  if (!idSchema.safeParse(id).success) throw notFound();
  const [row] = await db
    .select({ branchId: ve.branchId, leftAt: ve.leftAt, erasedAt: ve.erasedAt })
    .from(ve)
    .where(and(eq(ve.tenantId, context.tenantId), eq(ve.id, id)));
  if (!row || !canAccessBranch(context, row.branchId)) throw notFound();
  if (row.leftAt || row.erasedAt)
    throw new GateError("Already marked as left.", "state");
  await db.transaction(async (tx) => {
    await tx
      .update(ve)
      .set({ leftAt: new Date() })
      .where(and(eq(ve.tenantId, context.tenantId), eq(ve.id, id)));
    await audit(
      tx,
      context.tenantId,
      context.userId,
      context.requestId ?? null,
      "visitor.left",
      "visitor_entry",
      id,
    );
  });
}

export type VisitorView = {
  id: string;
  branchName: string;
  purpose: VisitPurpose;
  visitorName: string | null;
  phone: string | null;
  meetingWith: string | null;
  note: string | null;
  passNumber: string | null;
  enteredAt: Date;
  leftAt: Date | null;
  erased: boolean;
};

/** Visitors still inside first, then the latest entries, in the person's branches. */
export async function listVisitors(
  db: Database,
  context: AccessContext,
): Promise<VisitorView[] | null> {
  if (!can(context, "visitors.record")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, GATE_FLAG))) return null;
  const b = schema.branches;
  const rows = await db
    .select({
      id: ve.id,
      branchId: ve.branchId,
      branchName: b.name,
      purpose: ve.purpose,
      visitorName: ve.visitorName,
      phone: ve.phone,
      meetingWith: ve.meetingWith,
      note: ve.note,
      passNumber: ve.passNumber,
      enteredAt: ve.enteredAt,
      leftAt: ve.leftAt,
      erasedAt: ve.erasedAt,
    })
    .from(ve)
    .innerJoin(b, and(eq(b.tenantId, ve.tenantId), eq(b.id, ve.branchId)))
    .where(eq(ve.tenantId, context.tenantId))
    .orderBy(sql`${ve.leftAt} IS NULL DESC`, desc(ve.enteredAt))
    .limit(200);
  return rows
    .filter((r) => canAccessBranch(context, r.branchId))
    .map(({ branchId: _b, erasedAt, ...r }) => {
      void _b;
      return { ...r, erased: erasedAt !== null };
    });
}

/** Visits per purpose in the person's branches since a day (counts survive erasure). */
export async function visitorCounts(
  db: Database,
  context: AccessContext,
  since: string,
): Promise<Record<VisitPurpose, number> | null> {
  if (!can(context, "visitors.record")) return null;
  const rows = await db
    .select({
      branchId: ve.branchId,
      purpose: ve.purpose,
      n: sql<number>`count(*)::int`,
    })
    .from(ve)
    .where(
      and(
        eq(ve.tenantId, context.tenantId),
        sql`${ve.enteredAt} >= ${since}::date`,
      ),
    )
    .groupBy(ve.branchId, ve.purpose);
  const out = Object.fromEntries(VISIT_PURPOSES.map((p) => [p, 0])) as Record<
    VisitPurpose,
    number
  >;
  for (const r of rows)
    if (canAccessBranch(context, r.branchId)) out[r.purpose] += r.n;
  return out;
}

/**
 * Cron: erase the personal details of visitor entries older than each institute's retention period, in every
 * institute (switch on or off: the data must go either way). Returns how many entries were erased.
 */
export async function eraseExpiredVisitors(
  db: Database,
  now: Date = new Date(),
): Promise<number> {
  const result = await db.execute(sql`
    update visitor_entries v
    set visitor_name = null, phone = null, meeting_with = null, note = null, pass_number = null,
      erased_at = ${now.toISOString()}::timestamptz,
      left_at = coalesce(v.left_at, greatest(v.entered_at, ${now.toISOString()}::timestamptz))
    where v.erased_at is null
      and v.entered_at < ${now.toISOString()}::timestamptz - make_interval(days => coalesce(
        (select s.retention_days from visitor_settings s where s.tenant_id = v.tenant_id),
        ${DEFAULT_VISITOR_RETENTION_DAYS}))`);
  return result.rowCount ?? 0;
}

// ------------------------------------------------------------------- pickups

type GateStudent = {
  studentId: string;
  fullName: string;
  admissionNumber: string | null;
  branchId: string;
  branchName: string;
};

/** The student's active enrollments, in branches the person may use. */
async function gateStudent(
  db: DbExecutor,
  context: AccessContext,
  studentId: string,
): Promise<GateStudent | null> {
  if (!idSchema.safeParse(studentId).success) return null;
  const rows = await db.execute<{
    student_id: string;
    full_name: string;
    admission_number: string | null;
    branch_id: string;
    branch_name: string;
  }>(sql`
    select s.id as student_id, s.full_name, s.admission_number, e.branch_id, b.name as branch_name
    from students s
    join student_enrollments e on e.tenant_id = s.tenant_id and e.student_id = s.id and e.status = 'active'
    join branches b on b.tenant_id = e.tenant_id and b.id = e.branch_id
    where s.tenant_id = ${context.tenantId} and s.id = ${studentId}
    order by e.activated_at desc`);
  const row = rows.rows.find((r) => canAccessBranch(context, r.branch_id));
  return row
    ? {
        studentId: row.student_id,
        fullName: row.full_name,
        admissionNumber: row.admission_number,
        branchId: row.branch_id,
        branchName: row.branch_name,
      }
    : null;
}

async function gateAccess(
  db: Database,
  context: AccessContext,
  permission: "pickups.release" | "pickups.manage",
) {
  if (!can(context, permission)) throw notFound();
  await assertFeature(db, context.tenantId, GATE_FLAG);
}

/** Students with an active enrollment in the person's branches whose name matches. */
export async function searchGateStudents(
  db: Database,
  context: AccessContext,
  query: string,
): Promise<GateStudent[] | null> {
  if (!can(context, "pickups.release") && !can(context, "pickups.manage"))
    return null;
  if (!(await isFeatureEnabled(db, context.tenantId, GATE_FLAG))) return null;
  const q = query.trim().slice(0, 60);
  if (q.length < 2) return [];
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await db.execute<{
    student_id: string;
    full_name: string;
    admission_number: string | null;
    branch_id: string;
    branch_name: string;
  }>(sql`
    select distinct on (s.id) s.id as student_id, s.full_name, s.admission_number, e.branch_id, b.name as branch_name
    from students s
    join student_enrollments e on e.tenant_id = s.tenant_id and e.student_id = s.id and e.status = 'active'
    join branches b on b.tenant_id = e.tenant_id and b.id = e.branch_id
    where s.tenant_id = ${context.tenantId}
      and (s.full_name ilike ${like} or s.admission_number ilike ${like})
    order by s.id, e.activated_at desc
    limit 100`);
  return rows.rows
    .filter((r) => canAccessBranch(context, r.branch_id))
    .slice(0, 20)
    .map((r) => ({
      studentId: r.student_id,
      fullName: r.full_name,
      admissionNumber: r.admission_number,
      branchId: r.branch_id,
      branchName: r.branch_name,
    }))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export type PickupPerson = {
  id: string;
  fullName: string;
  relationship: string;
  phone: string;
  validUntil: string | null;
  addedByFamily: boolean;
  revoked: boolean;
  expired: boolean;
};
export type PickupHistoryEntry = {
  outcome: PickupOutcome;
  collectorName: string;
  refusalReason: string | null;
  recordedBy: string;
  at: Date;
};

async function peopleOf(
  db: DbExecutor,
  tenantId: string,
  studentId: string,
  today: string,
): Promise<PickupPerson[]> {
  const rows = await db
    .select()
    .from(ap)
    .where(and(eq(ap.tenantId, tenantId), eq(ap.studentId, studentId)))
    .orderBy(sql`${ap.revokedAt} IS NOT NULL`, asc(ap.fullName));
  return rows.map((r) => ({
    id: r.id,
    fullName: r.fullName,
    relationship: r.relationship,
    phone: r.phone,
    validUntil: r.validUntil,
    addedByFamily: r.addedByGuardianId !== null,
    revoked: r.revokedAt !== null,
    expired: r.validUntil !== null && r.validUntil < today,
  }));
}

/** Guardians with a verified, active link: names and relationship only (no phone at the gate). */
async function guardiansOf(
  db: DbExecutor,
  tenantId: string,
  studentId: string,
): Promise<{ guardianId: string; fullName: string; relationship: string }[]> {
  const sg = schema.studentGuardians;
  const g = schema.guardians;
  return db
    .select({
      guardianId: g.id,
      fullName: g.fullName,
      relationship: sg.relationshipType,
    })
    .from(sg)
    .innerJoin(g, and(eq(g.tenantId, sg.tenantId), eq(g.id, sg.guardianId)))
    .where(
      and(
        eq(sg.tenantId, tenantId),
        eq(sg.studentId, studentId),
        eq(sg.verificationStatus, "verified"),
        eq(sg.accessStatus, "active"),
      ),
    )
    .orderBy(asc(g.fullName));
}

async function historyOf(
  db: DbExecutor,
  tenantId: string,
  studentId: string,
  limit = 30,
): Promise<PickupHistoryEntry[]> {
  const u = schema.users;
  return db
    .select({
      outcome: pr.outcome,
      collectorName: pr.collectorName,
      refusalReason: pr.refusalReason,
      recordedBy: u.name,
      at: pr.recordedAt,
    })
    .from(pr)
    .innerJoin(u, eq(u.id, pr.recordedByUserId))
    .where(and(eq(pr.tenantId, tenantId), eq(pr.studentId, studentId)))
    .orderBy(desc(pr.recordedAt))
    .limit(limit);
}

export async function gateView(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<{
  student: GateStudent;
  people: PickupPerson[];
  guardians: { guardianId: string; fullName: string; relationship: string }[];
  history: PickupHistoryEntry[];
  canRelease: boolean;
  canManage: boolean;
} | null> {
  const canRelease = can(context, "pickups.release");
  const canManage = can(context, "pickups.manage");
  if (!canRelease && !canManage) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, GATE_FLAG))) return null;
  const student = await gateStudent(db, context, studentId);
  if (!student) return null;
  const today = await institutionToday(db, context.tenantId);
  const [people, guardians, history] = await Promise.all([
    peopleOf(db, context.tenantId, student.studentId, today),
    guardiansOf(db, context.tenantId, student.studentId),
    historyOf(db, context.tenantId, student.studentId),
  ]);
  return { student, people, guardians, history, canRelease, canManage };
}

/**
 * Release a student to an authorised person or a verified guardian. Anyone not (or no longer) authorised is
 * recorded as a refused attempt and the outcome says so.
 */
export async function releaseStudent(
  db: Database,
  context: AccessContext,
  studentId: string,
  to: { personId?: string; guardianId?: string },
): Promise<{ outcome: PickupOutcome }> {
  await gateAccess(db, context, "pickups.release");
  const student = await gateStudent(db, context, studentId);
  if (!student) throw notFound();
  const today = await institutionToday(db, context.tenantId);
  let collectorName: string | null = null;
  let ok = false;
  if (to.personId && idSchema.safeParse(to.personId).success) {
    const person = (
      await peopleOf(db, context.tenantId, student.studentId, today)
    ).find((p) => p.id === to.personId);
    if (person) {
      collectorName = person.fullName;
      ok = !person.revoked && !person.expired;
    }
  } else if (to.guardianId && idSchema.safeParse(to.guardianId).success) {
    const guardian = (
      await guardiansOf(db, context.tenantId, student.studentId)
    ).find((g) => g.guardianId === to.guardianId);
    if (guardian) {
      collectorName = guardian.fullName;
      ok = true;
    }
  }
  if (!collectorName) throw notFound();
  return db.transaction(async (tx) => {
    await tx.insert(pr).values({
      tenantId: context.tenantId,
      studentId: student.studentId,
      branchId: student.branchId,
      outcome: ok ? "released" : "refused",
      authorisedPickupId: ok && to.personId ? to.personId : null,
      guardianId: ok && to.guardianId ? to.guardianId : null,
      collectorName,
      refusalReason: ok ? null : "No longer authorised (revoked or expired).",
      recordedByUserId: context.userId,
    });
    await audit(
      tx,
      context.tenantId,
      context.userId,
      context.requestId ?? null,
      ok ? "pickup.released" : "pickup.refused",
      "student",
      student.studentId,
    );
    return { outcome: ok ? "released" : "refused" };
  });
}

export const refusalSchema = z.object({
  collectorName: z.string().trim().min(1, "Give the person's name.").max(120),
  reason: z.string().trim().min(1, "Give the reason.").max(300),
});

/** Someone not on the list came for the student: record it, release nothing. */
export async function recordRefusedPickup(
  db: Database,
  context: AccessContext,
  studentId: string,
  input: z.input<typeof refusalSchema>,
): Promise<void> {
  await gateAccess(db, context, "pickups.release");
  const student = await gateStudent(db, context, studentId);
  if (!student) throw notFound();
  const d = refusalSchema.parse(input);
  await db.transaction(async (tx) => {
    await tx.insert(pr).values({
      tenantId: context.tenantId,
      studentId: student.studentId,
      branchId: student.branchId,
      outcome: "refused",
      collectorName: d.collectorName,
      refusalReason: d.reason,
      recordedByUserId: context.userId,
    });
    await audit(
      tx,
      context.tenantId,
      context.userId,
      context.requestId ?? null,
      "pickup.refused",
      "student",
      student.studentId,
    );
  });
}

export const personSchema = z.object({
  fullName: z.string().trim().min(1, "Give the person's name.").max(120),
  relationship: z
    .string()
    .trim()
    .min(1, "Say who they are to the child.")
    .max(60),
  phone: z.string().trim().min(1, "Give a mobile number.").max(20),
  validUntil: z
    .string()
    .trim()
    .default("")
    .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Use a date."),
});

async function insertPerson(
  db: Database,
  tenantId: string,
  userId: string,
  requestId: string | null,
  studentId: string,
  guardianId: string | null,
  input: z.input<typeof personSchema>,
): Promise<{ id: string }> {
  const d = personSchema.parse(input);
  const phone = tenDigitPhone(d.phone);
  if (!phone) throw new GateError("Enter a 10-digit mobile number.");
  const today = await institutionToday(db, tenantId);
  if (d.validUntil && d.validUntil < today)
    throw new GateError("The valid-until date has passed.");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(ap)
      .values({
        tenantId,
        studentId,
        fullName: d.fullName,
        relationship: d.relationship,
        phone,
        validUntil: d.validUntil || null,
        addedByUserId: userId,
        addedByGuardianId: guardianId,
      })
      .returning({ id: ap.id });
    await audit(
      tx,
      tenantId,
      userId,
      requestId,
      "pickup_person.added",
      "student",
      studentId,
      { person: row!.id, byFamily: guardianId !== null },
    );
    return { id: row!.id };
  });
}

async function revokePerson(
  db: Database,
  tenantId: string,
  userId: string,
  requestId: string | null,
  studentId: string,
  personId: string,
): Promise<void> {
  if (!idSchema.safeParse(personId).success) throw notFound();
  await db.transaction(async (tx) => {
    const done = await tx
      .update(ap)
      .set({ revokedAt: new Date(), revokedByUserId: userId })
      .where(
        and(
          eq(ap.tenantId, tenantId),
          eq(ap.id, personId),
          eq(ap.studentId, studentId),
          isNull(ap.revokedAt),
        ),
      )
      .returning({ id: ap.id });
    if (!done.length) throw notFound();
    await audit(
      tx,
      tenantId,
      userId,
      requestId,
      "pickup_person.revoked",
      "student",
      studentId,
      {
        person: personId,
      },
    );
  });
}

export async function addPickupPerson(
  db: Database,
  context: AccessContext,
  studentId: string,
  input: z.input<typeof personSchema>,
): Promise<{ id: string }> {
  await gateAccess(db, context, "pickups.manage");
  const student = await gateStudent(db, context, studentId);
  if (!student) throw notFound();
  return insertPerson(
    db,
    context.tenantId,
    context.userId,
    context.requestId ?? null,
    student.studentId,
    null,
    input,
  );
}

export async function revokePickupPerson(
  db: Database,
  context: AccessContext,
  studentId: string,
  personId: string,
): Promise<void> {
  await gateAccess(db, context, "pickups.manage");
  const student = await gateStudent(db, context, studentId);
  if (!student) throw notFound();
  await revokePerson(
    db,
    context.tenantId,
    context.userId,
    context.requestId ?? null,
    student.studentId,
    personId,
  );
}

// -------------------------------------------- family (called by parent-portal after its own check)

/** For the parent portal only, after it has checked the guardian's verified link to this student. */
export async function familyPickups(
  db: Database,
  tenantId: string,
  studentId: string,
): Promise<{ people: PickupPerson[]; history: PickupHistoryEntry[] } | null> {
  if (!(await isFeatureEnabled(db, tenantId, GATE_FLAG))) return null;
  const today = await institutionToday(db, tenantId);
  const [people, history] = await Promise.all([
    peopleOf(db, tenantId, studentId, today),
    historyOf(db, tenantId, studentId, 50),
  ]);
  return { people, history };
}

export async function familyAddPickupPerson(
  db: Database,
  checked: {
    tenantId: string;
    userId: string;
    guardianId: string;
    studentId: string;
  },
  input: z.input<typeof personSchema>,
): Promise<{ id: string }> {
  await assertFeature(db, checked.tenantId, GATE_FLAG);
  return insertPerson(
    db,
    checked.tenantId,
    checked.userId,
    null,
    checked.studentId,
    checked.guardianId,
    input,
  );
}

export async function familyRevokePickupPerson(
  db: Database,
  checked: { tenantId: string; userId: string; studentId: string },
  personId: string,
): Promise<void> {
  await assertFeature(db, checked.tenantId, GATE_FLAG);
  await revokePerson(
    db,
    checked.tenantId,
    checked.userId,
    null,
    checked.studentId,
    personId,
  );
}
