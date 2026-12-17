import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  archivedAtColumn,
  createdAtColumn,
  idColumn,
  updatedAtColumn,
} from "../conventions";
import { studentEnrollments } from "./applications";
import { examinations } from "./examinations";
import { storedFiles } from "./files";
import { users } from "./identity";
import { branchPrograms } from "./organisation";
import { students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * A term report card's shape (Phase 41, ADR-0049): which examinations of one program at one branch make the term,
 * whether a teacher remark is printed, and the dates whose attendance is counted. A card for ONE examination needs no
 * template.
 */
export const reportCardTemplates = pgTable(
  "report_card_templates",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    name: text("name").notNull(),
    examinationIds: uuid("examination_ids").array().notNull(),
    remarksEnabled: boolean("remarks_enabled").notNull().default(true),
    attendanceFrom: date("attendance_from", { mode: "string" }),
    attendanceTo: date("attendance_to", { mode: "string" }),
    archivedAt: archivedAtColumn(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("report_card_templates_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("report_card_templates_name_key").on(
      t.tenantId,
      t.branchProgramId,
      sql`lower(${t.name})`,
    ),
    foreignKey({
      name: "report_card_templates_pair_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    check(
      "report_card_templates_values_valid",
      sql`btrim(${t.name}) = ${t.name} AND char_length(${t.name}) BETWEEN 1 AND 80
        AND cardinality(${t.examinationIds}) BETWEEN 1 AND 12
        AND ((${t.attendanceFrom} IS NULL) = (${t.attendanceTo} IS NULL))
        AND (${t.attendanceFrom} IS NULL OR ${t.attendanceFrom} <= ${t.attendanceTo})`,
    ),
  ],
);

/**
 * A teacher's remark for one student on one card (a template or one examination). Changed until the card is
 * generated again; the generated PDF keeps the remark it printed.
 */
export const reportCardRemarks = pgTable(
  "report_card_remarks",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    templateId: uuid("template_id"),
    examinationId: uuid("examination_id"),
    enrollmentId: uuid("enrollment_id").notNull(),
    remark: text("remark").notNull(),
    writtenByUserId: uuid("written_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    uniqueIndex("report_card_remarks_key").on(
      t.tenantId,
      sql`coalesce(${t.templateId}, ${t.examinationId})`,
      t.enrollmentId,
    ),
    foreignKey({
      name: "report_card_remarks_template_fk",
      columns: [t.tenantId, t.templateId],
      foreignColumns: [reportCardTemplates.tenantId, reportCardTemplates.id],
    }),
    foreignKey({
      name: "report_card_remarks_examination_fk",
      columns: [t.tenantId, t.examinationId],
      foreignColumns: [examinations.tenantId, examinations.id],
    }),
    foreignKey({
      name: "report_card_remarks_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    check(
      "report_card_remarks_values_valid",
      sql`(${t.templateId} IS NULL) <> (${t.examinationId} IS NULL)
        AND char_length(btrim(${t.remark})) BETWEEN 1 AND 400`,
    ),
  ],
);

/**
 * One generated report card PDF for one student: a term (template) or one examination. Built only from PUBLISHED
 * results (the current result versions at generation time). Regenerating adds a new version; parents get the latest.
 * The file is private storage, reached only through short-lived links after a permission check. Never changed or
 * deleted (trigger).
 */
export const reportCards = pgTable(
  "report_cards",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    templateId: uuid("template_id"),
    examinationId: uuid("examination_id"),
    enrollmentId: uuid("enrollment_id").notNull(),
    studentId: uuid("student_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    branchId: uuid("branch_id").notNull(),
    version: integer("version").notNull(),
    fileId: uuid("file_id").notNull(),
    sha256: text("sha256").notNull(),
    /** The result versions printed. Parents see the card only while every one of them is still current. */
    publicationIds: uuid("publication_ids").array().notNull(),
    remark: text("remark"),
    generatedByUserId: uuid("generated_by_user_id")
      .notNull()
      .references(() => users.id),
    generatedAt: timestamptz("generated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("report_cards_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("report_cards_version_key").on(
      t.tenantId,
      sql`coalesce(${t.templateId}, ${t.examinationId})`,
      t.enrollmentId,
      t.version,
    ),
    index("report_cards_student_idx").on(t.tenantId, t.studentId),
    foreignKey({
      name: "report_cards_template_fk",
      columns: [t.tenantId, t.templateId],
      foreignColumns: [reportCardTemplates.tenantId, reportCardTemplates.id],
    }),
    foreignKey({
      name: "report_cards_examination_fk",
      columns: [t.tenantId, t.examinationId],
      foreignColumns: [examinations.tenantId, examinations.id],
    }),
    foreignKey({
      name: "report_cards_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    foreignKey({
      name: "report_cards_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "report_cards_file_fk",
      columns: [t.tenantId, t.fileId],
      foreignColumns: [storedFiles.tenantId, storedFiles.id],
    }),
    check(
      "report_cards_values_valid",
      sql`(${t.templateId} IS NULL) <> (${t.examinationId} IS NULL)
        AND (${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)
        AND ${t.version} >= 1
        AND cardinality(${t.publicationIds}) >= 1
        AND ${t.sha256} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export type ReportCardTemplateRow = typeof reportCardTemplates.$inferSelect;
export type ReportCardRow = typeof reportCards.$inferSelect;
