import { eq } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { issueAdmissionNumber } from "@/modules/students/admission-number";
import { insertActiveEnrollment } from "@/modules/students/enrollments";
import { StudentNotFoundError } from "@/modules/students/errors";
import {
  ApplicationIncompleteError,
  InvalidApplicationStepError,
} from "./application-errors";
import { reasonSchema } from "./application-validators";
import {
  auditStatusChange,
  lockApplication,
  lockSelectablePair,
  type LockedApplication,
} from "./applications";

/**
 * Moving an application through approval to an active enrollment (Phase 11, ADR-0010):
 *
 *   in_progress --submit--> pending_approval --approve--> approved --activate--> enrolled
 *                               \--reject--> rejected         \--(withdraw, see ./applications)--> withdrawn
 *
 * Submitting needs a chosen branch and program and a recorded duplicate review. If the institute does not require
 * approval (`tenant_settings.admission_approval_required` is false) submitting approves in the same step. Approving
 * and rejecting need `admissions.approve`; activating needs `enrollments.manage`. Each step locks the application
 * row, checks the status it expects, and writes the activity log in the same transaction, so two people clicking at
 * once cannot both succeed. Activation is where the student identity is created or reused, the admission number is
 * issued if the student has none, and the enrollment is recorded.
 */
function expectStatus(
  application: LockedApplication,
  expected: LockedApplication["status"],
  message: string,
): void {
  if (application.status !== expected) {
    throw new InvalidApplicationStepError(message);
  }
}

function assertReady(application: LockedApplication): string {
  if (!application.branchProgramId) {
    throw new ApplicationIncompleteError(
      "Choose a branch and program for this application first.",
    );
  }
  if (application.duplicateReviewStatus === "pending") {
    throw new ApplicationIncompleteError(
      "Review possible duplicates first: confirm this is a new student, or link the existing student.",
    );
  }
  return application.branchProgramId;
}

export async function submitApplication(
  db: Database,
  context: AccessContext,
  applicationId: string,
): Promise<{ status: "pending_approval" | "approved" }> {
  assertCan(context, "admissions.manage");
  return db.transaction(async (tx) => {
    const application = await lockApplication(tx, context, applicationId);
    expectStatus(
      application,
      "in_progress",
      "Only an application that is in progress can be submitted.",
    );
    await lockSelectablePair(tx, context, assertReady(application));
    const [settings] = await tx
      .select({
        required: schema.tenantSettings.admissionApprovalRequired,
      })
      .from(schema.tenantSettings)
      .where(eq(schema.tenantSettings.tenantId, context.tenantId));
    const approvalRequired = settings?.required ?? true;
    if (approvalRequired) {
      await tx
        .update(schema.admissionApplications)
        .set({ status: "pending_approval" })
        .where(eq(schema.admissionApplications.id, application.id));
      await auditStatusChange(tx, context, {
        applicationId: application.id,
        from: "in_progress",
        to: "pending_approval",
      });
      return { status: "pending_approval" as const };
    }
    await tx
      .update(schema.admissionApplications)
      .set({
        status: "approved",
        decidedByUserId: context.userId,
        decidedAt: new Date(),
      })
      .where(eq(schema.admissionApplications.id, application.id));
    await auditStatusChange(tx, context, {
      applicationId: application.id,
      from: "in_progress",
      to: "approved",
      extra: { approvalNotRequired: true },
    });
    return { status: "approved" as const };
  });
}

export async function approveApplication(
  db: Database,
  context: AccessContext,
  applicationId: string,
): Promise<void> {
  assertCan(context, "admissions.approve");
  await db.transaction(async (tx) => {
    const application = await lockApplication(tx, context, applicationId);
    expectStatus(
      application,
      "pending_approval",
      "Only an application waiting for approval can be approved.",
    );
    await lockSelectablePair(tx, context, assertReady(application));
    await tx
      .update(schema.admissionApplications)
      .set({
        status: "approved",
        decidedByUserId: context.userId,
        decidedAt: new Date(),
      })
      .where(eq(schema.admissionApplications.id, application.id));
    await auditStatusChange(tx, context, {
      applicationId: application.id,
      from: "pending_approval",
      to: "approved",
    });
  });
}

export async function rejectApplication(
  db: Database,
  context: AccessContext,
  applicationId: string,
  reason: string,
): Promise<void> {
  assertCan(context, "admissions.approve");
  const why = reasonSchema.parse(reason);
  await db.transaction(async (tx) => {
    const application = await lockApplication(tx, context, applicationId);
    expectStatus(
      application,
      "pending_approval",
      "Only an application waiting for approval can be rejected.",
    );
    await tx
      .update(schema.admissionApplications)
      .set({
        status: "rejected",
        decisionReason: why,
        decidedByUserId: context.userId,
        decidedAt: new Date(),
      })
      .where(eq(schema.admissionApplications.id, application.id));
    await auditStatusChange(tx, context, {
      applicationId: application.id,
      from: "pending_approval",
      to: "rejected",
      reason: why,
    });
  });
}

/**
 * Activates an approved application: creates the student (or reuses the one chosen at review), issues the admission
 * number if the student has none, and records the enrollment, all in one transaction. A second enrollment for a
 * student who already has one is the normal case (school and coaching): nothing stops it, and it keeps its own id.
 */
export async function activateApplication(
  db: Database,
  context: AccessContext,
  applicationId: string,
): Promise<{ studentId: string; enrollmentId: string }> {
  assertCan(context, "enrollments.manage");
  return db.transaction(async (tx) => {
    const application = await lockApplication(tx, context, applicationId);
    expectStatus(
      application,
      "approved",
      "Only an approved application can be activated.",
    );
    const pair = await lockSelectablePair(
      tx,
      context,
      assertReady(application),
    );

    const s = schema.students;
    let studentId: string;
    let admissionNumber: string | null;
    if (application.duplicateReviewStatus === "linked_existing") {
      const [existing] = await tx
        .select({ id: s.id, admissionNumber: s.admissionNumber })
        .from(s)
        .where(eq(s.id, application.studentId!))
        .for("update");
      if (!existing) throw new StudentNotFoundError();
      studentId = existing.id;
      admissionNumber = existing.admissionNumber;
    } else {
      const [created] = await tx
        .insert(s)
        .values({
          tenantId: context.tenantId,
          fullName: application.applicantName,
          dateOfBirth: application.dateOfBirth,
        })
        .returning({ id: s.id });
      studentId = created!.id;
      admissionNumber = null;
      await writeAuditLog(tx, {
        tenantId: context.tenantId,
        actorUserId: context.userId,
        source: "app",
        action: "student.created",
        resourceType: "student",
        resourceId: studentId,
        newValues: { source: "admission", applicationId: application.id },
        requestId: context.requestId ?? null,
      });
    }

    if (admissionNumber === null) {
      const issued = await issueAdmissionNumber(tx, context.tenantId);
      await tx
        .update(s)
        .set({ admissionNumber: issued })
        .where(eq(s.id, studentId));
      await writeAuditLog(tx, {
        tenantId: context.tenantId,
        actorUserId: context.userId,
        source: "app",
        action: "student.admission_number_issued",
        resourceType: "student",
        resourceId: studentId,
        requestId: context.requestId ?? null,
      });
    }

    const enrollment = await insertActiveEnrollment(tx, context, {
      studentId,
      branchProgramId: pair.id,
      branchId: pair.branchId,
      applicationId: application.id,
    });
    await tx
      .update(schema.admissionApplications)
      .set({ status: "enrolled", studentId })
      .where(eq(schema.admissionApplications.id, application.id));
    await auditStatusChange(tx, context, {
      applicationId: application.id,
      from: "approved",
      to: "enrolled",
      extra: { studentId, enrollmentId: enrollment.id },
    });
    return { studentId, enrollmentId: enrollment.id };
  });
}
