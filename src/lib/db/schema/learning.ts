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
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { schoolSections, subjects } from "./academics";
import { coachingBatches } from "./coaching";
import { storedFiles } from "./files";
import { users } from "./identity";
import { branchPrograms } from "./organisation";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const LEARNING_ITEM_KINDS = ["homework", "resource"] as const;
export type LearningItemKind = (typeof LEARNING_ITEM_KINDS)[number];
export const LEARNING_ITEM_STATUSES = [
  "draft",
  "published",
  "archived",
] as const;
export type LearningItemStatus = (typeof LEARNING_ITEM_STATUSES)[number];

/**
 * Homework and learning resources (Phase 23A.2, ADR-0030). One table: the two kinds differ only in that homework has
 * a due date and a resource has a file. An item belongs to one branch-program; it reaches students and guardians only
 * through its `resource_assignments` (sections or batches) once published. Never deleted; published content is frozen
 * (database triggers), so archiving is the only change after publishing.
 */
export const learningItems = pgTable(
  "learning_items",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    kind: text("kind").$type<LearningItemKind>().notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    subjectId: uuid("subject_id"),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    dueOn: date("due_on"),
    fileId: uuid("file_id"),
    status: text("status")
      .$type<LearningItemStatus>()
      .notNull()
      .default("draft"),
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
    unique("learning_items_tenant_id_id_key").on(t.tenantId, t.id),
    unique("learning_items_tenant_id_pair_branch_key").on(
      t.tenantId,
      t.id,
      t.branchProgramId,
      t.branchId,
    ),
    index("learning_items_tenant_status_idx").on(t.tenantId, t.status),
    foreignKey({
      name: "learning_items_pair_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    foreignKey({
      name: "learning_items_subject_fk",
      columns: [t.tenantId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        subjects.tenantId,
        subjects.id,
        subjects.branchProgramId,
      ],
    }),
    foreignKey({
      name: "learning_items_file_fk",
      columns: [t.tenantId, t.fileId],
      foreignColumns: [storedFiles.tenantId, storedFiles.id],
    }),
    check(
      "learning_items_kind_valid",
      sql`${t.kind} IN ('homework', 'resource')`,
    ),
    check(
      "learning_items_status_valid",
      sql`${t.status} IN ('draft', 'published', 'archived')`,
    ),
    check(
      "learning_items_title_valid",
      sql`btrim(${t.title}) <> '' AND char_length(${t.title}) <= 150`,
    ),
    check("learning_items_body_valid", sql`char_length(${t.body}) <= 5000`),
    check(
      "learning_items_shape",
      sql`(${t.kind} = 'homework' OR (${t.dueOn} IS NULL AND ${t.fileId} IS NOT NULL))
        AND (${t.kind} = 'resource' OR btrim(${t.body}) <> '' OR ${t.fileId} IS NOT NULL)`,
    ),
    check(
      "learning_items_published_consistent",
      sql`(${t.publishedByUserId} IS NULL) = (${t.publishedAt} IS NULL)
        AND (${t.status} = 'published') <= (${t.publishedAt} IS NOT NULL)
        AND (${t.status} = 'archived') = (${t.archivedAt} IS NOT NULL)
        AND (${t.archivedByUserId} IS NULL) = (${t.archivedAt} IS NULL)`,
    ),
  ],
);

/**
 * Who an item is assigned to: one section or one batch of the item's own branch-program. Rows are added and removed
 * only while the item is a draft; they never change.
 */
export const resourceAssignments = pgTable(
  "resource_assignments",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    itemId: uuid("item_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("resource_assignments_target_key")
      .on(t.tenantId, t.itemId, t.sectionId, t.batchId)
      .nullsNotDistinct(),
    index("resource_assignments_item_idx").on(t.tenantId, t.itemId),
    index("resource_assignments_section_idx").on(t.tenantId, t.sectionId),
    index("resource_assignments_batch_idx").on(t.tenantId, t.batchId),
    foreignKey({
      name: "resource_assignments_item_fk",
      columns: [t.tenantId, t.itemId, t.branchProgramId, t.branchId],
      foreignColumns: [
        learningItems.tenantId,
        learningItems.id,
        learningItems.branchProgramId,
        learningItems.branchId,
      ],
    }),
    foreignKey({
      name: "resource_assignments_section_fk",
      columns: [t.tenantId, t.sectionId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolSections.tenantId,
        schoolSections.id,
        schoolSections.branchProgramId,
        schoolSections.branchId,
      ],
    }),
    foreignKey({
      name: "resource_assignments_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    check(
      "resource_assignments_group_valid",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL)`,
    ),
  ],
);

export type LearningItemRow = typeof learningItems.$inferSelect;
export type ResourceAssignmentRow = typeof resourceAssignments.$inferSelect;
