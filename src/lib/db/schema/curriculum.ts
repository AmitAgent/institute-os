import { sql } from "drizzle-orm";
import {
  check,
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
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { subjects } from "./academics";
import { storedFiles } from "./files";
import { users } from "./identity";
import { learningItems } from "./learning";
import { concepts, lessonConcepts, type ContentSource } from "./lessons";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Education layer, Phase 60 (ADR-0065): what a concept means (objectives), what it needs first (prerequisites), and
 * where teachers point for it (resource references). AI may suggest objectives and prerequisites; they count only once
 * a teacher reviewed them. A reference records where material is and on what terms the institute may use it; a
 * textbook reference never holds the book's text.
 */
export const CURRICULUM_STATUSES = ["draft", "reviewed", "retired"] as const;
export type CurriculumStatus = (typeof CURRICULUM_STATUSES)[number];
export const EVIDENCE_TYPES = [
  "oral",
  "written",
  "worked_solution",
  "diagram",
  "practical",
  "choice",
] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];
export const PREREQUISITE_RELATIONS = ["requires", "helps"] as const;
export type PrerequisiteRelation = (typeof PREREQUISITE_RELATIONS)[number];
export const REFERENCE_KINDS = [
  "textbook",
  "worksheet",
  "video",
  "teacher_note",
] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];
export const AUTHORISED_USES = [
  "institute_owned",
  "publisher_licence",
  "open_licence",
  "teacher_authored",
] as const;
export type AuthorisedUse = (typeof AUTHORISED_USES)[number];
export const REFERENCE_STATUSES = ["draft", "published", "archived"] as const;
export type ReferenceStatus = (typeof REFERENCE_STATUSES)[number];

const reviewedConsistent = (t: {
  status: unknown;
  reviewedByUserId: unknown;
  reviewedAt: unknown;
}) =>
  sql`(${t.reviewedByUserId} IS NULL) = (${t.reviewedAt} IS NULL)
    AND (${t.status} = 'reviewed') <= (${t.reviewedAt} IS NOT NULL)`;

/** A measurable statement of what a student can do once they understand a concept. Retired, never deleted. */
export const learningObjectives = pgTable(
  "learning_objectives",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    conceptId: uuid("concept_id").notNull(),
    statement: text("statement").notNull(),
    evidenceType: text("evidence_type").$type<EvidenceType>().notNull(),
    status: text("status").$type<CurriculumStatus>().notNull(),
    source: text("source").$type<ContentSource>().notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamptz("reviewed_at"),
    retiredByUserId: uuid("retired_by_user_id").references(() => users.id),
    retiredAt: timestamptz("retired_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("learning_objectives_tenant_id_id_key").on(t.tenantId, t.id),
    unique("learning_objectives_tenant_id_concept_key").on(
      t.tenantId,
      t.id,
      t.conceptId,
    ),
    index("learning_objectives_concept_idx").on(
      t.tenantId,
      t.conceptId,
      t.status,
    ),
    foreignKey({
      name: "learning_objectives_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    check(
      "learning_objectives_statement_valid",
      sql`btrim(${t.statement}) <> '' AND char_length(${t.statement}) <= 300`,
    ),
    check(
      "learning_objectives_evidence_valid",
      sql`${t.evidenceType} IN ('oral', 'written', 'worked_solution', 'diagram', 'practical', 'choice')`,
    ),
    check(
      "learning_objectives_status_valid",
      sql`${t.status} IN ('draft', 'reviewed', 'retired')`,
    ),
    check(
      "learning_objectives_source_valid",
      sql`${t.source} IN ('teacher', 'ai_draft')`,
    ),
    check("learning_objectives_reviewed_consistent", reviewedConsistent(t)),
    check(
      "learning_objectives_retired_consistent",
      sql`(${t.status} = 'retired') = (${t.retiredAt} IS NOT NULL)
        AND (${t.retiredByUserId} IS NULL) = (${t.retiredAt} IS NULL)`,
    ),
  ],
);

/**
 * “To learn `concept`, a student first needs `prerequisite`” (`requires`), or “finds it easier with” (`helps`). A
 * cycle (A needs B needs … needs A) is refused by the service and by a database trigger. Retired, never deleted.
 */
export const conceptPrerequisites = pgTable(
  "concept_prerequisites",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    conceptId: uuid("concept_id").notNull(),
    prerequisiteConceptId: uuid("prerequisite_concept_id").notNull(),
    relation: text("relation").$type<PrerequisiteRelation>().notNull(),
    status: text("status").$type<CurriculumStatus>().notNull(),
    source: text("source").$type<ContentSource>().notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamptz("reviewed_at"),
    retiredByUserId: uuid("retired_by_user_id").references(() => users.id),
    retiredAt: timestamptz("retired_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("concept_prerequisites_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("concept_prerequisites_pair_key")
      .on(t.tenantId, t.conceptId, t.prerequisiteConceptId)
      .where(sql`${t.status} <> 'retired'`),
    index("concept_prerequisites_prerequisite_idx").on(
      t.tenantId,
      t.prerequisiteConceptId,
    ),
    foreignKey({
      name: "concept_prerequisites_concept_fk",
      columns: [t.tenantId, t.conceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    foreignKey({
      name: "concept_prerequisites_prerequisite_fk",
      columns: [t.tenantId, t.prerequisiteConceptId],
      foreignColumns: [concepts.tenantId, concepts.id],
    }),
    check(
      "concept_prerequisites_not_self",
      sql`${t.conceptId} <> ${t.prerequisiteConceptId}`,
    ),
    check(
      "concept_prerequisites_relation_valid",
      sql`${t.relation} IN ('requires', 'helps')`,
    ),
    check(
      "concept_prerequisites_status_valid",
      sql`${t.status} IN ('draft', 'reviewed', 'retired')`,
    ),
    check(
      "concept_prerequisites_source_valid",
      sql`${t.source} IN ('teacher', 'ai_draft')`,
    ),
    check("concept_prerequisites_reviewed_consistent", reviewedConsistent(t)),
    check(
      "concept_prerequisites_retired_consistent",
      sql`(${t.status} = 'retired') = (${t.retiredAt} IS NOT NULL)
        AND (${t.retiredByUserId} IS NULL) = (${t.retiredAt} IS NULL)`,
    ),
  ],
);

/**
 * Where material for teaching is, and the terms on which the institute may use it. A textbook reference records title,
 * board, edition and pages, never the book's text (`excerpt` stays empty). `authorised_use` is empty until someone
 * records it; AI processing needs it and the owner's `education.resource_processing` switch. Published references
 * are frozen (database trigger); archiving is the only change after that, apart from recording the authorised use
 * once.
 */
export const resourceReferences = pgTable(
  "resource_references",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    kind: text("kind").$type<ReferenceKind>().notNull(),
    title: text("title").notNull(),
    subjectId: uuid("subject_id"),
    branchProgramId: uuid("branch_program_id"),
    board: text("board").notNull().default(""),
    edition: text("edition").notNull().default(""),
    pageFrom: integer("page_from"),
    pageTo: integer("page_to"),
    url: text("url"),
    learningItemId: uuid("learning_item_id"),
    fileId: uuid("file_id"),
    /** Text the institute may use (a teacher's own note or worksheet). Always empty for a textbook. */
    excerpt: text("excerpt").notNull().default(""),
    authorisedUse: text("authorised_use").$type<AuthorisedUse>(),
    authorisedByUserId: uuid("authorised_by_user_id").references(
      () => users.id,
    ),
    authorisedAt: timestamptz("authorised_at"),
    note: text("note").notNull().default(""),
    status: text("status").$type<ReferenceStatus>().notNull().default("draft"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    publishedByUserId: uuid("published_by_user_id").references(() => users.id),
    publishedAt: timestamptz("published_at"),
    archivedByUserId: uuid("archived_by_user_id").references(() => users.id),
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("resource_references_tenant_id_id_key").on(t.tenantId, t.id),
    index("resource_references_tenant_status_idx").on(t.tenantId, t.status),
    index("resource_references_subject_idx").on(t.tenantId, t.subjectId),
    foreignKey({
      name: "resource_references_subject_fk",
      columns: [t.tenantId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        subjects.tenantId,
        subjects.id,
        subjects.branchProgramId,
      ],
    }),
    foreignKey({
      name: "resource_references_item_fk",
      columns: [t.tenantId, t.learningItemId],
      foreignColumns: [learningItems.tenantId, learningItems.id],
    }),
    foreignKey({
      name: "resource_references_file_fk",
      columns: [t.tenantId, t.fileId],
      foreignColumns: [storedFiles.tenantId, storedFiles.id],
    }),
    check(
      "resource_references_kind_valid",
      sql`${t.kind} IN ('textbook', 'worksheet', 'video', 'teacher_note')`,
    ),
    check(
      "resource_references_title_valid",
      sql`btrim(${t.title}) <> '' AND char_length(${t.title}) <= 200`,
    ),
    check(
      "resource_references_subject_pair",
      sql`(${t.subjectId} IS NULL) = (${t.branchProgramId} IS NULL)`,
    ),
    check(
      "resource_references_details_valid",
      sql`char_length(${t.board}) <= 80 AND char_length(${t.edition}) <= 80 AND char_length(${t.note}) <= 1000
        AND (${t.url} IS NULL OR (char_length(${t.url}) <= 500 AND ${t.url} ~ '^https://'))`,
    ),
    check(
      "resource_references_pages_valid",
      sql`(${t.pageFrom} IS NULL OR ${t.pageFrom} >= 1) AND (${t.pageTo} IS NULL OR (${t.pageFrom} IS NOT NULL AND ${t.pageTo} >= ${t.pageFrom} AND ${t.pageTo} <= 5000))`,
    ),
    check(
      "resource_references_no_book_text",
      sql`char_length(${t.excerpt}) <= 4000 AND (${t.kind} <> 'textbook' OR ${t.excerpt} = '')`,
    ),
    check(
      "resource_references_authorised_use_valid",
      sql`(${t.authorisedUse} IS NULL OR ${t.authorisedUse} IN ('institute_owned', 'publisher_licence', 'open_licence', 'teacher_authored'))
        AND (${t.authorisedUse} IS NULL) = (${t.authorisedAt} IS NULL)
        AND (${t.authorisedByUserId} IS NULL) = (${t.authorisedAt} IS NULL)
        AND (${t.kind} <> 'textbook' OR ${t.authorisedUse} IS DISTINCT FROM 'teacher_authored')`,
    ),
    check(
      "resource_references_status_valid",
      sql`${t.status} IN ('draft', 'published', 'archived')`,
    ),
    check(
      "resource_references_published_consistent",
      sql`(${t.publishedByUserId} IS NULL) = (${t.publishedAt} IS NULL)
        AND (${t.status} = 'published') <= (${t.publishedAt} IS NOT NULL)
        AND (${t.status} = 'archived') = (${t.archivedAt} IS NOT NULL)
        AND (${t.archivedByUserId} IS NULL) = (${t.archivedAt} IS NULL)`,
    ),
  ],
);

/** A reference a teacher attached to an accepted concept of a lesson record (optional; lessons work without one). */
export const lessonConceptReferences = pgTable(
  "lesson_concept_references",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    lessonConceptId: uuid("lesson_concept_id").notNull(),
    referenceId: uuid("reference_id").notNull(),
    pages: text("pages").notNull().default(""),
    addedByUserId: uuid("added_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("lesson_concept_references_key").on(
      t.tenantId,
      t.lessonConceptId,
      t.referenceId,
    ),
    index("lesson_concept_references_reference_idx").on(
      t.tenantId,
      t.referenceId,
    ),
    foreignKey({
      name: "lesson_concept_references_concept_fk",
      columns: [t.tenantId, t.lessonConceptId],
      foreignColumns: [lessonConcepts.tenantId, lessonConcepts.id],
    }),
    foreignKey({
      name: "lesson_concept_references_reference_fk",
      columns: [t.tenantId, t.referenceId],
      foreignColumns: [resourceReferences.tenantId, resourceReferences.id],
    }),
    check(
      "lesson_concept_references_pages_valid",
      sql`char_length(${t.pages}) <= 60`,
    ),
  ],
);

export type LearningObjectiveRow = typeof learningObjectives.$inferSelect;
export type ConceptPrerequisiteRow = typeof conceptPrerequisites.$inferSelect;
export type ResourceReferenceRow = typeof resourceReferences.$inferSelect;
