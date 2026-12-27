import { sql } from "drizzle-orm";
import {
  boolean,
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
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn } from "../conventions";
import { branches, programs } from "./organisation";
import { coachingBatches } from "./coaching";
import { students } from "./students";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

/**
 * What an institute lets its promo Shorts say (Phase 92, ADR-0101). These tables belong to the ERP side: CarryON gets
 * them only as plain facts from `src/modules/promo-sources`. A row never changes its words: it is added, and later
 * removed (`removed_at`), so what an approved Short rests on cannot change under it.
 */
const removedAt = () =>
  timestamp("removed_at", { withTimezone: true, mode: "date", precision: 3 });
const addedBy = () =>
  uuid("created_by_user_id")
    .notNull()
    .references(() => users.id);

export const PROMO_PHOTO_SUBJECTS = [
  "campus",
  "classroom",
  "event",
  "students",
] as const;
export type PromoPhotoSubject = (typeof PROMO_PHOTO_SUBJECTS)[number];

export const promoPhotos = pgTable(
  "promo_photos",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    subject: text("subject").$type<PromoPhotoSubject>().notNull(),
    description: text("description").notNull(),
    /** The owner's word: false = no recognisable child in it; true = every one of them is in promo_photo_students. */
    showsChildren: boolean("shows_children").notNull(),
    storageKey: text("storage_key").notNull(),
    sha256: text("sha256").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    createdByUserId: addedBy(),
    createdAt: createdAtColumn(),
    removedAt: removedAt(),
  },
  (t) => [
    unique("promo_photos_tenant_id_id_key").on(t.tenantId, t.id),
    unique("promo_photos_storage_key_key").on(t.storageKey),
    index("promo_photos_list_idx").on(t.tenantId, t.createdAt),
    check(
      "promo_photos_values_valid",
      sql`${t.subject} IN ('campus', 'classroom', 'event', 'students')
        AND char_length(btrim(${t.description})) BETWEEN 1 AND 120
        AND ${t.storageKey} LIKE 'tenants/' || ${t.tenantId}::text || '/%' AND ${t.storageKey} !~ '\\.\\.'
        AND ${t.sha256} ~ '^[0-9a-f]{64}$' AND ${t.sizeBytes} BETWEEN 1 AND 5242880
        AND ${t.width} BETWEEN 1 AND 6000 AND ${t.height} BETWEEN 1 AND 6000`,
    ),
  ],
);

export const promoPhotoStudents = pgTable(
  "promo_photo_students",
  {
    tenantId: tenantIdColumn(),
    photoId: uuid("photo_id").notNull(),
    studentId: uuid("student_id").notNull(),
  },
  (t) => [
    primaryKey({
      name: "promo_photo_students_pkey",
      columns: [t.tenantId, t.photoId, t.studentId],
    }),
    foreignKey({
      name: "promo_photo_students_photo_fk",
      columns: [t.tenantId, t.photoId],
      foreignColumns: [promoPhotos.tenantId, promoPhotos.id],
    }),
    foreignKey({
      name: "promo_photo_students_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
  ],
);

/** A program (optionally one batch of it) taking admissions, with its dates. */
export const promoOpenings = pgTable(
  "promo_openings",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    programId: uuid("program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    batchId: uuid("batch_id"),
    opensOn: date("opens_on", { mode: "string" }),
    /** The last day of admissions: after it this opening is never used. */
    closesOn: date("closes_on", { mode: "string" }).notNull(),
    startsOn: date("starts_on", { mode: "string" }),
    createdByUserId: addedBy(),
    createdAt: createdAtColumn(),
    removedAt: removedAt(),
  },
  (t) => [
    unique("promo_openings_tenant_id_id_key").on(t.tenantId, t.id),
    index("promo_openings_list_idx").on(t.tenantId, t.closesOn),
    foreignKey({
      name: "promo_openings_program_fk",
      columns: [t.tenantId, t.programId],
      foreignColumns: [programs.tenantId, programs.id],
    }),
    foreignKey({
      name: "promo_openings_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "promo_openings_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    check(
      "promo_openings_dates_valid",
      sql`${t.opensOn} IS NULL OR ${t.opensOn} <= ${t.closesOn}`,
    ),
  ],
);

/** One line about fees in the owner's own words. Used only while the owner has marked it public. */
export const promoFeeHighlights = pgTable(
  "promo_fee_highlights",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    text: text("text").notNull(),
    isPublic: boolean("is_public").notNull().default(false),
    createdByUserId: addedBy(),
    createdAt: createdAtColumn(),
    removedAt: removedAt(),
  },
  (t) => [
    unique("promo_fee_highlights_tenant_id_id_key").on(t.tenantId, t.id),
    check(
      "promo_fee_highlights_text_valid",
      sql`char_length(btrim(${t.text})) BETWEEN 3 AND 120`,
    ),
  ],
);

/** A student whose result the institute is proud of. Used only while a verified guardian agrees. */
export const promoToppers = pgTable(
  "promo_toppers",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    achievement: text("achievement").notNull(),
    createdByUserId: addedBy(),
    createdAt: createdAtColumn(),
    removedAt: removedAt(),
  },
  (t) => [
    unique("promo_toppers_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "promo_toppers_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    check(
      "promo_toppers_text_valid",
      sql`char_length(btrim(${t.achievement})) BETWEEN 3 AND 80`,
    ),
  ],
);
