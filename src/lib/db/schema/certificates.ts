import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { studentEnrollments } from "./applications";
import { users } from "./identity";
import { students } from "./students";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * Certificates and student ID cards, Phase 75 (ADR-0080). Each has a gapless serial per institute and year and a short
 * verification code a third party can check. Issued documents are never edited or deleted: a certificate is revoked
 * with a reason, an ID card is replaced or revoked.
 */
export const CERTIFICATE_KINDS = [
  "bonafide",
  "participation",
  "achievement",
  "course_completion",
] as const;
export type CertificateKind = (typeof CERTIFICATE_KINDS)[number];
export const SERIAL_KINDS = ["certificate", "id_card"] as const;
export type SerialKind = (typeof SERIAL_KINDS)[number];

/** The last serial used per institute, kind and year; taken with a row lock so serials have no gaps. */
export const documentSerials = pgTable(
  "document_serials",
  {
    tenantId: tenantIdColumn(),
    kind: text("kind").$type<SerialKind>().notNull(),
    year: integer("year").notNull(),
    last: integer("last").notNull(),
  },
  (t) => [
    primaryKey({
      name: "document_serials_pkey",
      columns: [t.tenantId, t.kind, t.year],
    }),
    check(
      "document_serials_valid",
      sql`${t.kind} IN (${list(SERIAL_KINDS)}) AND ${t.year} BETWEEN 2000 AND 2200 AND ${t.last} >= 1`,
    ),
  ],
);

export const certificates = pgTable(
  "certificates",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    kind: text("kind").$type<CertificateKind>().notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    issuedOn: date("issued_on", { mode: "string" }).notNull(),
    serial: text("serial").notNull(),
    verificationCode: text("verification_code").notNull(),
    issuedByUserId: uuid("issued_by_user_id")
      .notNull()
      .references(() => users.id),
    revokedAt: timestamptz("revoked_at"),
    revokedReason: text("revoked_reason"),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("certificates_tenant_id_id_key").on(t.tenantId, t.id),
    unique("certificates_serial_key").on(t.tenantId, t.serial),
    uniqueIndex("certificates_code_key").on(t.verificationCode),
    index("certificates_student_idx").on(t.tenantId, t.studentId),
    foreignKey({
      name: "certificates_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "certificates_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    check(
      "certificates_valid",
      sql`${t.kind} IN (${list(CERTIFICATE_KINDS)})
        AND btrim(${t.title}) <> '' AND char_length(${t.title}) <= 120
        AND btrim(${t.body}) <> '' AND char_length(${t.body}) <= 800
        AND ${t.serial} ~ '^CERT-[0-9]{4}-[0-9]{4,}$'
        AND ${t.verificationCode} ~ '^[A-HJ-NP-Z2-9]{10}$'
        AND (${t.revokedAt} IS NULL) = (${t.revokedReason} IS NULL)
        AND (${t.revokedAt} IS NULL) = (${t.revokedByUserId} IS NULL)
        AND (${t.revokedReason} IS NULL OR (btrim(${t.revokedReason}) <> '' AND char_length(${t.revokedReason}) <= 300))`,
    ),
  ],
);

export const ID_CARD_STATUSES = ["active", "replaced", "revoked"] as const;
export type IdCardStatus = (typeof ID_CARD_STATUSES)[number];

export const studentIdCards = pgTable(
  "student_id_cards",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    enrollmentId: uuid("enrollment_id").notNull(),
    cardNumber: text("card_number").notNull(),
    validUntil: date("valid_until", { mode: "string" }).notNull(),
    verificationCode: text("verification_code").notNull(),
    status: text("status").$type<IdCardStatus>().notNull().default("active"),
    endedReason: text("ended_reason"),
    issuedByUserId: uuid("issued_by_user_id")
      .notNull()
      .references(() => users.id),
    issuedOn: date("issued_on", { mode: "string" }).notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("student_id_cards_tenant_id_id_key").on(t.tenantId, t.id),
    unique("student_id_cards_number_key").on(t.tenantId, t.cardNumber),
    uniqueIndex("student_id_cards_code_key").on(t.verificationCode),
    uniqueIndex("student_id_cards_active_key")
      .on(t.tenantId, t.studentId)
      .where(sql`${t.status} = 'active'`),
    foreignKey({
      name: "student_id_cards_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "student_id_cards_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    check(
      "student_id_cards_valid",
      sql`${t.status} IN (${list(ID_CARD_STATUSES)})
        AND ${t.cardNumber} ~ '^ID-[0-9]{4}-[0-9]{4,}$'
        AND ${t.verificationCode} ~ '^[A-HJ-NP-Z2-9]{10}$'
        AND ${t.validUntil} > ${t.issuedOn}
        AND (${t.status} = 'active') = (${t.endedReason} IS NULL)
        AND (${t.endedReason} IS NULL OR (btrim(${t.endedReason}) <> '' AND char_length(${t.endedReason}) <= 300))`,
    ),
  ],
);

export type CertificateRow = typeof certificates.$inferSelect;
export type StudentIdCardRow = typeof studentIdCards.$inferSelect;
