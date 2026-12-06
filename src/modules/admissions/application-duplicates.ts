import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { EnrollmentStatus } from "@/lib/db/schema/applications";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { StudentNotFoundError } from "@/modules/students/errors";
import { studentVisibility } from "@/modules/students/shared";
import { InvalidApplicationStepError } from "./application-errors";
import { idSchema } from "./application-validators";
import {
  getApplication,
  lockApplication,
  type LockedApplication,
} from "./applications";
import { branchScopeSql } from "./scope";

/**
 * Duplicate-check support (Phase 11, ADR-0010, README §7.3). The system LISTS students who might be the same child
 * and a PERSON decides. It never merges, never links by itself, and an application cannot be activated until a
 * person has recorded one of two decisions: "this is a new student" or "this is that existing student".
 *
 * Possible matches are students with the same name (ignoring case and extra spaces), flagged when the date of birth
 * is also the same. A phone number is deliberately NOT used: families share numbers, and ADR-0009 keeps phone
 * numbers out of search. Someone limited to some branches is shown only students they may see (enrolled in their
 * branches); an all-branch person sees every possible match. Admissions are central in the pilot, so duplicate
 * review belongs with all-branch staff.
 */
export type PossibleDuplicate = {
  studentId: string;
  fullName: string;
  dateOfBirth: string | null;
  admissionNumber: string | null;
  sameDateOfBirth: boolean;
  enrollments: {
    branchName: string;
    programName: string;
    status: EnrollmentStatus;
  }[];
};

const MAX_MATCHES = 20;

/** Lower case, single spaces: the same rule the database query applies to stored names. */
export function normaliseName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

async function matchesFor(
  db: Database | DbTransaction,
  context: AccessContext,
  application: { applicantName: string; dateOfBirth: string | null },
): Promise<PossibleDuplicate[]> {
  const s = schema.students;
  const stored = sql`lower(regexp_replace(btrim(${s.fullName}), '[[:space:]]+', ' ', 'g'))`;
  const rows = await db
    .select({
      id: s.id,
      fullName: s.fullName,
      dateOfBirth: s.dateOfBirth,
      admissionNumber: s.admissionNumber,
    })
    .from(s)
    .where(
      and(
        eq(s.tenantId, context.tenantId),
        sql`${stored} = ${normaliseName(application.applicantName)}`,
        studentVisibility(context) ?? undefined,
      ),
    )
    .orderBy(asc(s.fullName), asc(s.id))
    .limit(MAX_MATCHES);
  if (rows.length === 0) return [];

  const e = schema.studentEnrollments;
  const enrollments = await db
    .select({
      studentId: e.studentId,
      status: e.status,
      branchName: schema.branches.name,
      programName: schema.programs.name,
    })
    .from(e)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, e.tenantId),
        eq(schema.branches.id, e.branchId),
      ),
    )
    .innerJoin(
      schema.branchPrograms,
      and(
        eq(schema.branchPrograms.tenantId, e.tenantId),
        eq(schema.branchPrograms.id, e.branchProgramId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, e.tenantId),
        eq(schema.programs.id, schema.branchPrograms.programId),
      ),
    )
    .where(
      and(
        eq(e.tenantId, context.tenantId),
        inArray(
          e.studentId,
          rows.map((row) => row.id),
        ),
        branchScopeSql(context, e.branchId),
      ),
    )
    .orderBy(asc(e.activatedAt));

  return rows.map((row) => ({
    studentId: row.id,
    fullName: row.fullName,
    dateOfBirth: row.dateOfBirth,
    admissionNumber: row.admissionNumber,
    sameDateOfBirth:
      application.dateOfBirth !== null &&
      row.dateOfBirth === application.dateOfBirth,
    enrollments: enrollments
      .filter((enrollment) => enrollment.studentId === row.id)
      .map((enrollment) => ({
        branchName: enrollment.branchName,
        programName: enrollment.programName,
        status: enrollment.status as EnrollmentStatus,
      })),
  }));
}

/** Students who might be this applicant. Needs `admissions.read` and `students.read`. */
export async function findPossibleDuplicates(
  db: Database,
  context: AccessContext,
  applicationId: string,
): Promise<PossibleDuplicate[]> {
  assertCan(context, "students.read");
  const application = await getApplication(db, context, applicationId);
  const matches = await matchesFor(db, context, application);
  // Same date of birth first: those are the likeliest to be the same child.
  return [...matches].sort(
    (x, y) => Number(y.sameDateOfBirth) - Number(x.sameDateOfBirth),
  );
}

function assertReviewable(application: LockedApplication): void {
  if (application.status !== "in_progress") {
    throw new InvalidApplicationStepError(
      "The duplicate review can only be changed while the application is in progress.",
    );
  }
}

/** Records "this is a new student". The student is created when the application is activated. */
export async function confirmNewStudent(
  db: Database,
  context: AccessContext,
  applicationId: string,
): Promise<void> {
  assertCan(context, "admissions.manage");
  await db.transaction(async (tx) => {
    const application = await lockApplication(tx, context, applicationId);
    assertReviewable(application);
    const possible = await matchesFor(tx, context, application);
    await tx
      .update(schema.admissionApplications)
      .set({
        duplicateReviewStatus: "confirmed_new",
        studentId: null,
        duplicateReviewedByUserId: context.userId,
        duplicateReviewedAt: new Date(),
      })
      .where(eq(schema.admissionApplications.id, application.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "admission_application.duplicate_reviewed",
      resourceType: "admission_application",
      resourceId: application.id,
      newValues: {
        decision: "confirmed_new",
        possibleMatches: possible.length,
      },
      requestId: context.requestId ?? null,
    });
  });
}

/** Records "this is that existing student": the enrollment will be added to them, not to a new record. */
export async function linkExistingStudent(
  db: Database,
  context: AccessContext,
  applicationId: string,
  studentId: string,
): Promise<void> {
  assertCan(context, "admissions.manage");
  assertCan(context, "students.read");
  const id = idSchema.safeParse(studentId);
  if (!id.success) throw new StudentNotFoundError();
  await db.transaction(async (tx) => {
    const application = await lockApplication(tx, context, applicationId);
    assertReviewable(application);
    const [student] = await tx
      .select({ id: schema.students.id })
      .from(schema.students)
      .where(
        and(
          eq(schema.students.tenantId, context.tenantId),
          eq(schema.students.id, id.data),
          studentVisibility(context) ?? undefined,
        ),
      );
    if (!student) throw new StudentNotFoundError();
    await tx
      .update(schema.admissionApplications)
      .set({
        duplicateReviewStatus: "linked_existing",
        studentId: student.id,
        duplicateReviewedByUserId: context.userId,
        duplicateReviewedAt: new Date(),
      })
      .where(eq(schema.admissionApplications.id, application.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "admission_application.duplicate_reviewed",
      resourceType: "admission_application",
      resourceId: application.id,
      newValues: { decision: "linked_existing", studentId: student.id },
      requestId: context.requestId ?? null,
    });
  });
}
