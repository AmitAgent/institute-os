import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { schoolSections } from "./academics";
import { studentEnrollments } from "./applications";
import { coachingBatches, coachingCourses } from "./coaching";
import { users } from "./identity";
import { notificationJobs } from "./notifications";
import { branchPrograms } from "./organisation";
import { guardians, students } from "./students";
import { tenantIdColumn } from "./tenancy";

export const ATTENDANCE_STATUSES = [
  "present",
  "absent",
  "late",
  "leave",
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const ATTENDANCE_SESSION_STATUSES = ["draft", "submitted"] as const;
export type AttendanceSessionStatus =
  (typeof ATTENDANCE_SESSION_STATUSES)[number];

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

const statusList = sql.raw(
  ATTENDANCE_STATUSES.map((value) => `'${value}'`).join(", "),
);

/**
 * One attendance sitting (Phase 20A.1, ADR-0027, README §9.1-9.4): ONE group (a school section, which fixes class and
 * academic year, or a coaching batch), one date and one label such as "Day" or "Period 1". Unique per group, date and
 * label, so two teachers cannot open the same sitting twice.
 *
 * A session starts as a draft; submitting freezes it. Triggers refuse every change to a submitted session, every
 * delete, and any change of group, date or label.
 */
export const attendanceSessions = pgTable(
  "attendance_sessions",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    courseId: uuid("course_id"),
    sessionDate: date("session_date", { mode: "string" }).notNull(),
    sessionLabel: text("session_label").notNull(),
    status: text("status").notNull().default("draft"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    submittedByUserId: uuid("submitted_by_user_id").references(() => users.id),
    submittedAt: timestamptz("submitted_at"),
    /** Phase 39: when absence alerts were first queued for this register, and by whom (the actual member). */
    absenceAlertsSentAt: timestamptz("absence_alerts_sent_at"),
    absenceAlertsSentByUserId: uuid(
      "absence_alerts_sent_by_user_id",
    ).references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("attendance_sessions_tenant_id_id_key").on(t.tenantId, t.id),
    // Records carry the pair and branch, and this key makes the database prove they match the session.
    unique("attendance_sessions_tenant_id_pair_branch_key").on(
      t.tenantId,
      t.id,
      t.branchProgramId,
      t.branchId,
    ),
    uniqueIndex("attendance_sessions_section_day_label_key")
      .on(t.tenantId, t.sectionId, t.sessionDate, t.sessionLabel)
      .where(sql`${t.sectionId} IS NOT NULL`),
    uniqueIndex("attendance_sessions_batch_day_label_key")
      .on(t.tenantId, t.batchId, t.sessionDate, t.sessionLabel)
      .where(sql`${t.batchId} IS NOT NULL`),
    index("attendance_sessions_tenant_date_idx").on(t.tenantId, t.sessionDate),
    foreignKey({
      name: "attendance_sessions_pair_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    foreignKey({
      name: "attendance_sessions_section_fk",
      columns: [t.tenantId, t.sectionId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolSections.tenantId,
        schoolSections.id,
        schoolSections.branchProgramId,
        schoolSections.branchId,
      ],
    }),
    foreignKey({
      name: "attendance_sessions_batch_fk",
      columns: [t.tenantId, t.batchId, t.courseId],
      foreignColumns: [
        coachingBatches.tenantId,
        coachingBatches.id,
        coachingBatches.courseId,
      ],
    }),
    foreignKey({
      name: "attendance_sessions_course_fk",
      columns: [t.tenantId, t.courseId, t.branchProgramId, t.branchId],
      foreignColumns: [
        coachingCourses.tenantId,
        coachingCourses.id,
        coachingCourses.branchProgramId,
        coachingCourses.branchId,
      ],
    }),
    check(
      "attendance_sessions_one_group",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL) AND (${t.batchId} IS NULL) = (${t.courseId} IS NULL)`,
    ),
    check(
      "attendance_sessions_label_valid",
      sql`${t.sessionLabel} = btrim(${t.sessionLabel}) AND char_length(${t.sessionLabel}) BETWEEN 1 AND 40`,
    ),
    check(
      "attendance_sessions_date_valid",
      sql`${t.sessionDate} >= DATE '2000-01-01'`,
    ),
    check(
      "attendance_sessions_status_valid",
      sql`${t.status} IN ('draft', 'submitted')`,
    ),
    check(
      "attendance_sessions_submitted_consistent",
      sql`(${t.status} = 'submitted') = (${t.submittedByUserId} IS NOT NULL)
          AND (${t.submittedByUserId} IS NULL) = (${t.submittedAt} IS NULL)`,
    ),
    check(
      "attendance_sessions_absence_alerts_valid",
      sql`(${t.absenceAlertsSentAt} IS NULL) = (${t.absenceAlertsSentByUserId} IS NULL)
          AND (${t.absenceAlertsSentAt} IS NULL OR ${t.status} = 'submitted')`,
    ),
  ],
);

/**
 * One enrollment's mark in one session. Per ENROLLMENT, not per student, so school and coaching attendance stay
 * apart: the composite keys make the database prove the enrollment sits in the session's branch-program pair, so a
 * coaching enrollment can never be marked in a school session or the reverse.
 *
 * While the session is a draft the mark may change freely. Once it is submitted a trigger refuses inserts, deletes
 * and every update except one that applies a matching correction row (`correction_id`, before and after statuses).
 */
export const attendanceRecords = pgTable(
  "attendance_records",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sessionId: uuid("session_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    status: text("status").notNull(),
    markedByUserId: uuid("marked_by_user_id")
      .notNull()
      .references(() => users.id),
    markedAt: timestamptz("marked_at").notNull().defaultNow(),
    /** The last correction applied after submission, if any. The trigger checks it against attendance_corrections. */
    correctionId: uuid("correction_id"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("attendance_records_tenant_id_id_key").on(t.tenantId, t.id),
    unique("attendance_records_tenant_id_session_key").on(
      t.tenantId,
      t.id,
      t.sessionId,
    ),
    unique("attendance_records_session_enrollment_key").on(
      t.tenantId,
      t.sessionId,
      t.enrollmentId,
    ),
    index("attendance_records_enrollment_idx").on(t.tenantId, t.enrollmentId),
    foreignKey({
      name: "attendance_records_session_fk",
      columns: [t.tenantId, t.sessionId, t.branchProgramId, t.branchId],
      foreignColumns: [
        attendanceSessions.tenantId,
        attendanceSessions.id,
        attendanceSessions.branchProgramId,
        attendanceSessions.branchId,
      ],
    }),
    foreignKey({
      name: "attendance_records_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId, t.branchProgramId, t.branchId],
      foreignColumns: [
        studentEnrollments.tenantId,
        studentEnrollments.id,
        studentEnrollments.branchProgramId,
        studentEnrollments.branchId,
      ],
    }),
    check(
      "attendance_records_status_valid",
      sql`${t.status} IN (${statusList})`,
    ),
  ],
);

/**
 * A change to a SUBMITTED mark (Phase 20B): before, after, a mandatory reason, who and when. Insert only: a trigger
 * refuses updates and deletes, so this table is the complete correction history.
 */
export const attendanceCorrections = pgTable(
  "attendance_corrections",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    recordId: uuid("record_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    previousStatus: text("previous_status").notNull(),
    newStatus: text("new_status").notNull(),
    reason: text("reason").notNull(),
    correctedByUserId: uuid("corrected_by_user_id")
      .notNull()
      .references(() => users.id),
    correctedAt: timestamptz("corrected_at").notNull().defaultNow(),
  },
  (t) => [
    unique("attendance_corrections_tenant_id_id_key").on(t.tenantId, t.id),
    index("attendance_corrections_record_idx").on(t.tenantId, t.recordId),
    index("attendance_corrections_session_idx").on(t.tenantId, t.sessionId),
    foreignKey({
      name: "attendance_corrections_record_fk",
      columns: [t.tenantId, t.recordId, t.sessionId],
      foreignColumns: [
        attendanceRecords.tenantId,
        attendanceRecords.id,
        attendanceRecords.sessionId,
      ],
    }),
    check(
      "attendance_corrections_statuses_valid",
      sql`${t.previousStatus} IN (${statusList}) AND ${t.newStatus} IN (${statusList}) AND ${t.previousStatus} <> ${t.newStatus}`,
    ),
    check(
      "attendance_corrections_reason_valid",
      sql`btrim(${t.reason}) <> '' AND char_length(btrim(${t.reason})) BETWEEN 3 AND 300`,
    ),
  ],
);

export const ABSENCE_ALERT_EVENTS = ["absence", "absence_corrected"] as const;
export type AbsenceAlertEvent = (typeof ABSENCE_ALERT_EVENTS)[number];
export const ABSENCE_ALERT_STATUSES = ["queued", "skipped"] as const;
export type AbsenceAlertStatus = (typeof ABSENCE_ALERT_STATUSES)[number];

/**
 * One absence message (or its correction) for one guardian of one absent student, on one channel (Phase 39,
 * ADR-0047). The idempotency key (`absence:<session>:<enrollment>:<guardian>`, or `absence_corrected:<correction>:
 * <guardian>`) is unique per institute, event and channel, so a double click or a retry never queues twice.
 *
 * `queued` points at the job that sends it (the job's deliveries say sent, delivered or failed); `skipped` records
 * why nothing was queued (opted out, no WhatsApp number, link not verified...). Never deleted.
 */
export const absenceAlerts = pgTable(
  "absence_alerts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sessionId: uuid("session_id").notNull(),
    recordId: uuid("record_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    studentId: uuid("student_id").notNull(),
    guardianId: uuid("guardian_id").notNull(),
    event: text("event").$type<AbsenceAlertEvent>().notNull(),
    channel: text("channel").notNull(),
    correctionId: uuid("correction_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").$type<AbsenceAlertStatus>().notNull(),
    skipReason: text("skip_reason"),
    jobId: uuid("job_id"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("absence_alerts_tenant_id_id_key").on(t.tenantId, t.id),
    unique("absence_alerts_key").on(
      t.tenantId,
      t.event,
      t.channel,
      t.idempotencyKey,
    ),
    index("absence_alerts_session_idx").on(t.tenantId, t.sessionId),
    foreignKey({
      name: "absence_alerts_record_fk",
      columns: [t.tenantId, t.recordId, t.sessionId],
      foreignColumns: [
        attendanceRecords.tenantId,
        attendanceRecords.id,
        attendanceRecords.sessionId,
      ],
    }),
    foreignKey({
      name: "absence_alerts_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "absence_alerts_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    foreignKey({
      name: "absence_alerts_job_fk",
      columns: [t.tenantId, t.jobId],
      foreignColumns: [notificationJobs.tenantId, notificationJobs.id],
    }),
    foreignKey({
      name: "absence_alerts_correction_fk",
      columns: [t.tenantId, t.correctionId],
      foreignColumns: [
        attendanceCorrections.tenantId,
        attendanceCorrections.id,
      ],
    }),
    check(
      "absence_alerts_values_valid",
      sql`${t.event} IN ('absence', 'absence_corrected')
          AND ${t.channel} IN ('whatsapp', 'email')
          AND char_length(${t.idempotencyKey}) BETWEEN 1 AND 200
          AND (${t.event} = 'absence_corrected') = (${t.correctionId} IS NOT NULL)
          AND ${t.status} IN ('queued', 'skipped')
          AND (${t.status} = 'queued') = (${t.jobId} IS NOT NULL)
          AND (${t.status} = 'skipped') = (${t.skipReason} IS NOT NULL)
          AND (${t.skipReason} IS NULL OR ${t.skipReason} ~ '^[a-z0-9_]{1,60}$')`,
    ),
  ],
);

export type AbsenceAlertRow = typeof absenceAlerts.$inferSelect;
export type AttendanceSessionRow = typeof attendanceSessions.$inferSelect;
export type AttendanceRecordRow = typeof attendanceRecords.$inferSelect;
export type AttendanceCorrectionRow = typeof attendanceCorrections.$inferSelect;
