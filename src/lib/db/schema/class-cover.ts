import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { users } from "./identity";
import { notificationJobs } from "./notifications";
import { teacherAssignments } from "./staff";
import { guardians, students } from "./students";
import { tenantIdColumn } from "./tenancy";

export const CLASS_COVER_NOTICE_STATUSES = ["queued", "skipped"] as const;
export type ClassCoverNoticeStatus =
  (typeof CLASS_COVER_NOTICE_STATUSES)[number];

/**
 * One "class cover" message to one guardian on one channel (Phase 50, ADR-0058): a substitute takes a class of their
 * child during a teacher's approved leave. Keyed `class_cover:<assignment>:<student>:<guardian>`, so pressing the
 * button twice never messages anyone twice. A guardian skipped at queue time is kept as `skipped` with the reason.
 * The assignment, student, guardian and key never change (trigger); rows are never deleted.
 */
export const classCoverNotices = pgTable(
  "class_cover_notices",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    teacherAssignmentId: uuid("teacher_assignment_id").notNull(),
    studentId: uuid("student_id").notNull(),
    guardianId: uuid("guardian_id").notNull(),
    channel: text("channel").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").$type<ClassCoverNoticeStatus>().notNull(),
    skipReason: text("skip_reason"),
    jobId: uuid("job_id"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("class_cover_notices_tenant_id_id_key").on(t.tenantId, t.id),
    unique("class_cover_notices_key").on(
      t.tenantId,
      t.channel,
      t.idempotencyKey,
    ),
    index("class_cover_notices_assignment_idx").on(
      t.tenantId,
      t.teacherAssignmentId,
    ),
    foreignKey({
      name: "class_cover_notices_assignment_fk",
      columns: [t.tenantId, t.teacherAssignmentId],
      foreignColumns: [teacherAssignments.tenantId, teacherAssignments.id],
    }),
    foreignKey({
      name: "class_cover_notices_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "class_cover_notices_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    foreignKey({
      name: "class_cover_notices_job_fk",
      columns: [t.tenantId, t.jobId],
      foreignColumns: [notificationJobs.tenantId, notificationJobs.id],
    }),
    check(
      "class_cover_notices_values_valid",
      sql`${t.channel} IN ('whatsapp', 'email')
          AND char_length(${t.idempotencyKey}) BETWEEN 1 AND 200
          AND ${t.status} IN ('queued', 'skipped')
          AND (${t.status} = 'queued') = (${t.jobId} IS NOT NULL)
          AND (${t.status} = 'skipped') = (${t.skipReason} IS NOT NULL)
          AND (${t.skipReason} IS NULL OR ${t.skipReason} ~ '^[a-z0-9_]{1,60}$')`,
    ),
  ],
);
