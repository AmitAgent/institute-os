import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import {
  archivedAtColumn,
  createdAtColumn,
  idColumn,
  updatedAtColumn,
} from "../conventions";
import { tenantMemberships } from "./access";
import { tenantIdColumn } from "./tenancy";

/**
 * Institute organisation (README §6, §33.1, ADR-0006): branches, programs and which program runs at
 * which branch. This is CONFIGURATION DATA. The pilot's branch and program arrangement lives only in the
 * development seed script; nothing in application code knows it.
 *
 * Every table follows ADR-0002: `tenant_id`, `UNIQUE (tenant_id, id)` and composite foreign keys, so a
 * branch-program link or a branch permission can never point at another institute's branch or program.
 * Rows are archived (`archived_at`), never deleted, because later phases attach enrollments, classes,
 * batches and fees to branch-program pairs.
 */

/**
 * Which academic model a program uses (README §8.1-8.3). Phase 12 builds the school-style structure
 * (classes, sections); Phase 13 builds the coaching-style one (courses, batches). Fixed at creation.
 */
export const ACADEMIC_MODELS = ["school", "coaching"] as const;
export type AcademicModel = (typeof ACADEMIC_MODELS)[number];

/** `all` = every branch of the institute. `limited` = only the branches listed in `branch_permissions`. */
export const BRANCH_SCOPES = ["all", "limited"] as const;
export type BranchScopeKind = (typeof BRANCH_SCOPES)[number];

export const programs = pgTable(
  "programs",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** Stable identifier inside the institute. Set at creation, never edited. */
    code: text("code").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    academicModel: text("academic_model").notNull(),
    /** Phase 08: shown on the public website only when `publicListed` is true. Written for the public. */
    publicSummary: text("public_summary"),
    publicListed: boolean("public_listed").notNull().default(false),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("programs_tenant_code_key").on(t.tenantId, t.code),
    unique("programs_tenant_id_id_key").on(t.tenantId, t.id),
    check(
      "programs_code_format",
      sql`${t.code} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(${t.code}) BETWEEN 1 AND 32`,
    ),
    check("programs_name_not_blank", sql`btrim(${t.name}) <> ''`),
    check(
      "programs_academic_model_valid",
      sql`${t.academicModel} IN ('school', 'coaching')`,
    ),
    check(
      "programs_public_summary_length",
      sql`char_length(${t.publicSummary}) <= 1000`,
    ),
  ],
);

export const branches = pgTable(
  "branches",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** Stable identifier inside the institute. Set at creation, never edited. */
    code: text("code").notNull(),
    name: text("name").notNull(),
    addressLine: text("address_line"),
    city: text("city"),
    state: text("state"),
    postalCode: text("postal_code"),
    contactPhone: text("contact_phone"),
    contactEmail: text("contact_email"),
    /** Phase 08: listing a branch publishes its name, code and address. Fails closed. */
    publicListed: boolean("public_listed").notNull().default(false),
    /** Phase 08: separate approval for showing this branch's phone and email publicly. Fails closed. */
    publicContactApproved: boolean("public_contact_approved")
      .notNull()
      .default(false),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("branches_tenant_code_key").on(t.tenantId, t.code),
    unique("branches_tenant_id_id_key").on(t.tenantId, t.id),
    check(
      "branches_code_format",
      sql`${t.code} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(${t.code}) BETWEEN 1 AND 32`,
    ),
    check("branches_name_not_blank", sql`btrim(${t.name}) <> ''`),
    check(
      "branches_contact_approval_needs_listing",
      sql`NOT ${t.publicContactApproved} OR ${t.publicListed}`,
    ),
  ],
);

/**
 * Which program runs at which branch. One row per pair for ever: removing a program from a branch sets
 * `archived_at`, and offering it again clears it, so the pair keeps one stable id for later phases.
 */
export const branchPrograms = pgTable(
  "branch_programs",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchId: uuid("branch_id").notNull(),
    programId: uuid("program_id").notNull(),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("branch_programs_tenant_branch_program_key").on(
      t.tenantId,
      t.branchId,
      t.programId,
    ),
    unique("branch_programs_tenant_id_id_key").on(t.tenantId, t.id),
    // Lets an application or enrollment carry BOTH the pair's id and its branch id and have the database prove they agree (Phase 11).
    unique("branch_programs_tenant_id_id_branch_key").on(
      t.tenantId,
      t.id,
      t.branchId,
    ),
    foreignKey({
      name: "branch_programs_tenant_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "branch_programs_tenant_program_fk",
      columns: [t.tenantId, t.programId],
      foreignColumns: [programs.tenantId, programs.id],
    }),
    index("branch_programs_program_id_idx").on(t.programId),
  ],
);

/**
 * The branches a LIMITED membership may work in (`tenant_memberships.branch_scope = 'limited'`). A
 * membership with scope `all` ignores this table. The scope flag, not the presence of rows, decides, so
 * deleting the rows can never silently widen someone's access: a limited membership with no rows sees nothing.
 */
export const branchPermissions = pgTable(
  "branch_permissions",
  {
    tenantId: tenantIdColumn(),
    membershipId: uuid("membership_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    primaryKey({
      name: "branch_permissions_pkey",
      columns: [t.membershipId, t.branchId],
    }),
    foreignKey({
      name: "branch_permissions_tenant_membership_fk",
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }),
    foreignKey({
      name: "branch_permissions_tenant_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    index("branch_permissions_branch_id_idx").on(t.branchId),
  ],
);

export type ProgramRow = typeof programs.$inferSelect;
export type BranchRow = typeof branches.$inferSelect;
export type BranchProgramRow = typeof branchPrograms.$inferSelect;
