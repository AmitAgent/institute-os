import { and, asc, eq } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { AttendanceStatus } from "@/lib/db/schema";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  AttendanceNoChangeError,
  AttendanceRecordNotFoundError,
  AttendanceSessionNotSubmittedError,
} from "./errors";
import { queueAbsenceCorrection } from "./absence-alerts";
import { getAttendanceSheet } from "./sessions";
import { correctionSchema, type CorrectionInput } from "./validators";

/**
 * Corrections to SUBMITTED attendance (Phase 20B, ADR-0027). Needs `attendance.correct` (owner only by default) and
 * the session's branch. The correction row, the mark change and the audit row are one transaction; the database
 * refuses a mark change without a matching correction, so this is the only way a submitted mark can change.
 */
const rec = schema.attendanceRecords;
const ses = schema.attendanceSessions;
const cor = schema.attendanceCorrections;

export async function correctAttendanceMark(
  db: Database,
  context: AccessContext,
  input: CorrectionInput,
): Promise<{ correctionId: string }> {
  assertCan(context, "attendance.correct");
  const data = correctionSchema.parse(input);
  return db.transaction(async (tx) => {
    const [record] = await tx
      .select({
        id: rec.id,
        sessionId: rec.sessionId,
        enrollmentId: rec.enrollmentId,
        status: rec.status,
        branchId: rec.branchId,
      })
      .from(rec)
      .where(and(eq(rec.tenantId, context.tenantId), eq(rec.id, data.recordId)))
      .for("update");
    if (!record || !canAccessBranch(context, record.branchId)) {
      throw new AttendanceRecordNotFoundError();
    }
    const [session] = await tx
      .select({ status: ses.status })
      .from(ses)
      .where(
        and(eq(ses.tenantId, context.tenantId), eq(ses.id, record.sessionId)),
      )
      .for("share");
    if (session?.status !== "submitted") {
      throw new AttendanceSessionNotSubmittedError();
    }
    if (record.status === data.status) throw new AttendanceNoChangeError();
    const [correction] = await tx
      .insert(cor)
      .values({
        tenantId: context.tenantId,
        recordId: record.id,
        sessionId: record.sessionId,
        previousStatus: record.status,
        newStatus: data.status,
        reason: data.reason,
        correctedByUserId: context.userId,
      })
      .returning({ id: cor.id });
    await tx
      .update(rec)
      .set({ status: data.status, correctionId: correction!.id })
      .where(and(eq(rec.tenantId, context.tenantId), eq(rec.id, record.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "attendance.corrected",
      resourceType: "attendance_record",
      resourceId: record.id,
      previousValues: { status: record.status },
      newValues: { status: data.status, correctionId: correction!.id },
      reason: data.reason,
      requestId: context.requestId ?? null,
    });
    // Phase 39: an absence corrected to present may tell the guardians who were messaged (off by default).
    if (record.status === "absent" && data.status === "present") {
      await queueAbsenceCorrection(tx, {
        tenantId: context.tenantId,
        userId: context.userId,
        recordId: record.id,
        correctionId: correction!.id,
      });
    }
    return { correctionId: correction!.id };
  });
}

export type CorrectionView = {
  id: string;
  studentName: string;
  previousStatus: AttendanceStatus;
  newStatus: AttendanceStatus;
  reason: string;
  correctedBy: string;
  correctedAt: Date;
};

/**
 * The full correction history of one session, oldest first, for anyone who may read the session (teacher of the
 * group or reviewer in its branch). Null when they may not.
 */
export async function listSessionCorrections(
  db: Database,
  context: AccessContext,
  sessionId: string,
): Promise<CorrectionView[] | null> {
  const sheet = await getAttendanceSheet(db, context, sessionId);
  if (!sheet) return null;
  const en = schema.studentEnrollments;
  const stu = schema.students;
  const users = schema.users;
  const rows = await db
    .select({
      id: cor.id,
      studentName: stu.fullName,
      previousStatus: cor.previousStatus,
      newStatus: cor.newStatus,
      reason: cor.reason,
      correctedBy: users.name,
      correctedAt: cor.correctedAt,
    })
    .from(cor)
    .innerJoin(
      rec,
      and(eq(rec.tenantId, cor.tenantId), eq(rec.id, cor.recordId)),
    )
    .innerJoin(
      en,
      and(eq(en.tenantId, rec.tenantId), eq(en.id, rec.enrollmentId)),
    )
    .innerJoin(
      stu,
      and(eq(stu.tenantId, en.tenantId), eq(stu.id, en.studentId)),
    )
    .innerJoin(users, eq(users.id, cor.correctedByUserId))
    .where(and(eq(cor.tenantId, context.tenantId), eq(cor.sessionId, sheet.id)))
    .orderBy(asc(cor.correctedAt), asc(cor.id));
  return rows.map((row) => ({
    ...row,
    previousStatus: row.previousStatus as AttendanceStatus,
    newStatus: row.newStatus as AttendanceStatus,
  }));
}
