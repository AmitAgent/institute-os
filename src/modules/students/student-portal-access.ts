import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import { isUniqueViolation } from "@/modules/academics-school/shared";
import {
  grantStudentPortalMembership,
  removeStudentPortalMembership,
} from "@/modules/identity-access/memberships";
import { emailSchema } from "@/modules/identity-access/password-policy";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { StudentNotFoundError } from "./errors";
import {
  PortalAccountUnavailableError,
  type PortalAccounts,
} from "./portal-access";
import { idSchema } from "./validators";

/**
 * Student-portal access (Phase 47, ADR-0055), the same shape as a guardian's (ADR-0024): staff with `students.portal`
 * and every branch enter the student's email; the account is found or created WITHOUT a password and the student
 * chooses one through the one-time setup link. The student must have an ACTIVE enrollment. The membership has only
 * the `student` role, and the student row points at it; nothing a browser sends says who a signed-in student is.
 * One sign-in is never both a guardian's and a student's (database trigger).
 */
export class StudentNotEnrolledError extends Error {
  constructor() {
    super(
      "Only a student with an active enrollment can have a student-portal login.",
    );
    this.name = "StudentNotEnrolledError";
  }
}
export class StudentAlreadyHasPortalError extends Error {
  constructor() {
    super("This student already has a student-portal login.");
    this.name = "StudentAlreadyHasPortalError";
  }
}

const st = schema.students;
const memberships = schema.tenantMemberships;
const createSchema = z.object({ email: emailSchema });

async function studentRow(
  db: Database,
  context: AccessContext,
  studentId: string,
) {
  const id = idSchema.safeParse(studentId);
  if (!id.success) throw new StudentNotFoundError();
  const [row] = await db
    .select({ id: st.id, fullName: st.fullName, membershipId: st.membershipId })
    .from(st)
    .where(and(eq(st.tenantId, context.tenantId), eq(st.id, id.data)));
  if (!row) throw new StudentNotFoundError();
  return row;
}

async function hasActiveEnrollment(
  db: Database,
  tenantId: string,
  studentId: string,
) {
  const en = schema.studentEnrollments;
  const [row] = await db
    .select({ id: en.id })
    .from(en)
    .where(
      and(
        eq(en.tenantId, tenantId),
        eq(en.studentId, studentId),
        eq(en.status, "active"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export type StudentPortalAccess =
  { status: "none"; mayCreate: boolean } | { status: "active"; email: string };

export async function getStudentPortalAccess(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<StudentPortalAccess> {
  assertCanAcrossAllBranches(context, "students.portal");
  const student = await studentRow(db, context, studentId);
  if (!student.membershipId)
    return {
      status: "none",
      mayCreate: await hasActiveEnrollment(db, context.tenantId, student.id),
    };
  const [row] = await db
    .select({ email: schema.users.email })
    .from(memberships)
    .innerJoin(schema.users, eq(schema.users.id, memberships.userId))
    .where(
      and(
        eq(memberships.tenantId, context.tenantId),
        eq(memberships.id, student.membershipId),
      ),
    );
  return { status: "active", email: row?.email ?? "" };
}

export async function createStudentPortalAccess(
  db: Database,
  context: AccessContext,
  accounts: PortalAccounts,
  studentId: string,
  input: { email: string },
): Promise<{ change: "created" }> {
  assertCanAcrossAllBranches(context, "students.portal");
  const { email } = createSchema.parse(input);
  const student = await studentRow(db, context, studentId);
  if (student.membershipId) throw new StudentAlreadyHasPortalError();
  if (!(await hasActiveEnrollment(db, context.tenantId, student.id)))
    throw new StudentNotEnrolledError();
  const user = await accounts.findOrCreateUser({
    email,
    name: student.fullName,
  });
  const [existing] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.tenantId, context.tenantId),
        eq(memberships.userId, user.id),
      ),
    );
  if (existing) {
    // An account that is already a guardian, a student or staff here is not reused for a student.
    throw new PortalAccountUnavailableError();
  }
  const granted = await grantStudentPortalMembership(db, context, user.id);
  if (granted.status !== "granted") throw new PortalAccountUnavailableError();
  const { membershipId } = granted;
  await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ membershipId: st.membershipId })
      .from(st)
      .where(and(eq(st.tenantId, context.tenantId), eq(st.id, student.id)))
      .for("update");
    if (locked?.membershipId) throw new StudentAlreadyHasPortalError();
    try {
      await tx
        .update(st)
        .set({ membershipId })
        .where(and(eq(st.tenantId, context.tenantId), eq(st.id, student.id)));
    } catch (error) {
      if (isUniqueViolation(error, "students_tenant_membership_key"))
        throw new PortalAccountUnavailableError();
      throw error;
    }
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      requestId: context.requestId,
      action: "student.portal_access_created",
      resourceType: "student",
      resourceId: student.id,
      newValues: { membershipId, accountCreated: user.created },
    });
  });
  await accounts.sendSetupLink(email);
  return { change: "created" };
}

export async function revokeStudentPortalAccess(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<{ change: "revoked" | "none" }> {
  assertCanAcrossAllBranches(context, "students.portal");
  const student = await studentRow(db, context, studentId);
  const membershipId = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ membershipId: st.membershipId })
      .from(st)
      .where(and(eq(st.tenantId, context.tenantId), eq(st.id, student.id)))
      .for("update");
    if (!locked?.membershipId) return null;
    await tx
      .update(st)
      .set({ membershipId: null })
      .where(and(eq(st.tenantId, context.tenantId), eq(st.id, student.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      requestId: context.requestId,
      action: "student.portal_access_revoked",
      resourceType: "student",
      resourceId: student.id,
      previousValues: { membershipId: locked.membershipId },
    });
    return locked.membershipId;
  });
  if (!membershipId) return { change: "none" };
  await removeStudentPortalMembership(db, context, membershipId);
  return { change: "revoked" };
}
