import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  APPLICATION_STATUSES,
  DOCUMENT_TYPES,
  type ApplicationStatus,
  type DuplicateReviewStatus,
} from "@/lib/db/schema/applications";
import {
  writeAuditLog,
  type DbExecutor,
  type DbTransaction,
} from "@/modules/audit";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { changedFields, normalisePage } from "@/modules/students/shared";
import {
  ApplicationAlreadyExistsError,
  ApplicationNotFoundError,
  BranchProgramUnavailableError,
  EnquiryNotConvertibleError,
  InvalidApplicationStepError,
} from "./application-errors";
import {
  applicationDetailsSchema,
  idSchema,
  newApplicationSchema,
  reasonSchema,
  type ApplicationDetailsInput,
  type NewApplicationInput,
} from "./application-validators";
import { APPLICATION_PAGE_SIZE } from "./constants";
import { EnquiryNotFoundError } from "./errors";
import { branchInScope, branchScopeSql } from "./scope";

/**
 * Staff reading and working on admission APPLICATIONS (Phase 11, ADR-0010). An application is one family's request for
 * one place. It is not a student: a student identity is only created, or matched to an existing one, when an
 * application is activated (./application-workflow) and only after a person has reviewed possible duplicates.
 *
 * Every function takes an AccessContext: the institute comes from it, never from the input, and every query filters
 * by it. Reading needs `admissions.read`; changing needs `admissions.manage`. Branch scope follows ./scope. An
 * application outside someone's branches, in another institute, or that does not exist, all give the same
 * "not found". The activity log gets ids, statuses and the NAMES of changed fields, never a name or phone number.
 */
export type ApplicationSummary = {
  id: string;
  applicantName: string;
  guardianName: string;
  status: ApplicationStatus;
  branchName: string | null;
  programName: string | null;
  createdAt: Date;
};

export type ApplicationDetail = ApplicationSummary & {
  dateOfBirth: string | null;
  guardianPhone: string;
  enquiryId: string | null;
  branchId: string | null;
  branchProgramId: string | null;
  duplicateReviewStatus: DuplicateReviewStatus;
  studentId: string | null;
  decisionReason: string | null;
  decidedAt: Date | null;
  updatedAt: Date;
};

export type ApplicationList = {
  items: ApplicationSummary[];
  page: number;
  hasNext: boolean;
};

const a = schema.admissionApplications;
const bp = schema.branchPrograms;

const selection = {
  id: a.id,
  applicantName: a.applicantName,
  guardianName: a.guardianName,
  status: a.status,
  createdAt: a.createdAt,
  dateOfBirth: a.dateOfBirth,
  guardianPhone: a.guardianPhone,
  enquiryId: a.enquiryId,
  branchId: a.branchId,
  branchProgramId: a.branchProgramId,
  duplicateReviewStatus: a.duplicateReviewStatus,
  studentId: a.studentId,
  decisionReason: a.decisionReason,
  decidedAt: a.decidedAt,
  updatedAt: a.updatedAt,
  branchName: schema.branches.name,
  programName: schema.programs.name,
};

function baseQuery(db: Database) {
  return db
    .select(selection)
    .from(a)
    .leftJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, a.tenantId),
        eq(schema.branches.id, a.branchId),
      ),
    )
    .leftJoin(
      bp,
      and(eq(bp.tenantId, a.tenantId), eq(bp.id, a.branchProgramId)),
    )
    .leftJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, a.tenantId),
        eq(schema.programs.id, bp.programId),
      ),
    );
}

type Row = Awaited<ReturnType<typeof baseQuery>>[number];

const summaryOf = (row: Row): ApplicationSummary => ({
  id: row.id,
  applicantName: row.applicantName,
  guardianName: row.guardianName,
  status: row.status as ApplicationStatus,
  branchName: row.branchName,
  programName: row.programName,
  createdAt: row.createdAt,
});

const statusFilterSchema = z.enum(APPLICATION_STATUSES);

/** Newest first. `status` filters; a bad status or page falls back to all / the first page. */
export async function listApplications(
  db: Database,
  context: AccessContext,
  options: { status?: string; page?: number } = {},
): Promise<ApplicationList> {
  assertCan(context, "admissions.read");
  const status = statusFilterSchema.safeParse(options.status);
  const page = normalisePage(options.page);
  const rows = await baseQuery(db)
    .where(
      and(
        eq(a.tenantId, context.tenantId),
        status.success ? eq(a.status, status.data) : undefined,
        branchScopeSql(context, a.branchId),
      ),
    )
    .orderBy(desc(a.createdAt), desc(a.id))
    .limit(APPLICATION_PAGE_SIZE + 1)
    .offset((page - 1) * APPLICATION_PAGE_SIZE);
  return {
    items: rows.slice(0, APPLICATION_PAGE_SIZE).map(summaryOf),
    page,
    hasNext: rows.length > APPLICATION_PAGE_SIZE,
  };
}

export async function getApplication(
  db: Database,
  context: AccessContext,
  applicationId: string,
): Promise<ApplicationDetail> {
  assertCan(context, "admissions.read");
  const id = idSchema.safeParse(applicationId);
  if (!id.success) throw new ApplicationNotFoundError();
  const [row] = await baseQuery(db).where(
    and(eq(a.tenantId, context.tenantId), eq(a.id, id.data)),
  );
  if (!row || !branchInScope(context, row.branchId)) {
    throw new ApplicationNotFoundError();
  }
  return {
    ...summaryOf(row),
    dateOfBirth: row.dateOfBirth,
    guardianPhone: row.guardianPhone,
    enquiryId: row.enquiryId,
    branchId: row.branchId,
    branchProgramId: row.branchProgramId,
    duplicateReviewStatus: row.duplicateReviewStatus as DuplicateReviewStatus,
    studentId: row.studentId,
    decisionReason: row.decisionReason,
    decidedAt: row.decidedAt,
    updatedAt: row.updatedAt,
  };
}

/** The application that was started from an enquiry, if this person may see it. Used by the enquiry screen. */
export async function findApplicationForEnquiry(
  db: Database,
  context: AccessContext,
  enquiryId: string,
): Promise<{ id: string; status: ApplicationStatus } | null> {
  assertCan(context, "admissions.read");
  const id = idSchema.safeParse(enquiryId);
  if (!id.success) return null;
  const [row] = await db
    .select({ id: a.id, status: a.status, branchId: a.branchId })
    .from(a)
    .where(and(eq(a.tenantId, context.tenantId), eq(a.enquiryId, id.data)));
  if (!row || !branchInScope(context, row.branchId)) return null;
  return { id: row.id, status: row.status as ApplicationStatus };
}

// ---------------------------------------------------------------- branch-program choices

export type SelectablePair = {
  id: string;
  branchId: string;
  branchName: string;
  programName: string;
};

/** Branch-program pairs that are offered right now (nothing archived), in the branches this person works in. */
export async function listSelectableBranchPrograms(
  db: Database,
  context: AccessContext,
): Promise<SelectablePair[]> {
  assertCan(context, "admissions.read");
  return db
    .select({
      id: bp.id,
      branchId: bp.branchId,
      branchName: schema.branches.name,
      programName: schema.programs.name,
    })
    .from(bp)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, bp.tenantId),
        eq(schema.branches.id, bp.branchId),
      ),
    )
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, bp.tenantId),
        eq(schema.programs.id, bp.programId),
      ),
    )
    .where(
      and(
        eq(bp.tenantId, context.tenantId),
        isNull(bp.archivedAt),
        isNull(schema.branches.archivedAt),
        isNull(schema.programs.archivedAt),
        branchScopeSql(context, bp.branchId),
      ),
    )
    .orderBy(asc(schema.branches.name), asc(schema.programs.name));
}

/**
 * Proves a branch-program is real, offered right now (the pair, its branch and its program all un-archived), belongs
 * to this institute and is in this person's branches, and keeps it that way until the transaction ends. Anything else
 * is "not available", so an unmapped pair, another institute's pair and an archived pair look the same.
 */
export async function lockSelectablePair(
  tx: DbTransaction,
  context: AccessContext,
  branchProgramId: string,
): Promise<{ id: string; branchId: string }> {
  const [pair] = await tx
    .select({ id: bp.id, branchId: bp.branchId, programId: bp.programId })
    .from(bp)
    .where(
      and(
        eq(bp.tenantId, context.tenantId),
        eq(bp.id, branchProgramId),
        isNull(bp.archivedAt),
      ),
    )
    .for("share");
  if (!pair || !branchInScope(context, pair.branchId)) {
    throw new BranchProgramUnavailableError();
  }
  const [live] = await tx
    .select({ branchId: schema.branches.id })
    .from(schema.branches)
    .innerJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, schema.branches.tenantId),
        eq(schema.programs.id, pair.programId),
        isNull(schema.programs.archivedAt),
      ),
    )
    .where(
      and(
        eq(schema.branches.tenantId, context.tenantId),
        eq(schema.branches.id, pair.branchId),
        isNull(schema.branches.archivedAt),
      ),
    );
  if (!live) throw new BranchProgramUnavailableError();
  return { id: pair.id, branchId: pair.branchId };
}

async function assertBranchAvailable(
  executor: DbExecutor,
  context: AccessContext,
  branchId: string,
): Promise<void> {
  const [branch] = await executor
    .select({ id: schema.branches.id })
    .from(schema.branches)
    .where(
      and(
        eq(schema.branches.tenantId, context.tenantId),
        eq(schema.branches.id, branchId),
        isNull(schema.branches.archivedAt),
      ),
    );
  if (!branch || !branchInScope(context, branchId)) {
    throw new BranchProgramUnavailableError(
      "Choose a branch you work in from the list.",
    );
  }
}

// ---------------------------------------------------------------- creating

async function insertChecklist(
  tx: DbTransaction,
  tenantId: string,
  applicationId: string,
): Promise<void> {
  await tx.insert(schema.admissionDocuments).values(
    DOCUMENT_TYPES.map((documentType) => ({
      tenantId,
      applicationId,
      documentType,
    })),
  );
}

/** Starts an application typed in directly at the office. Needs `admissions.manage`. */
export async function createApplication(
  db: Database,
  context: AccessContext,
  input: NewApplicationInput,
): Promise<{ id: string }> {
  assertCan(context, "admissions.manage");
  const data = newApplicationSchema.parse(input);
  if (!branchInScope(context, data.branchId)) {
    throw new BranchProgramUnavailableError(
      "Choose a branch you work in from the list.",
    );
  }
  return db.transaction(async (tx) => {
    if (data.branchId) await assertBranchAvailable(tx, context, data.branchId);
    const [created] = await tx
      .insert(a)
      .values({
        tenantId: context.tenantId,
        applicantName: data.applicantName,
        dateOfBirth: data.dateOfBirth,
        guardianName: data.guardianName,
        guardianPhone: data.guardianPhone,
        branchId: data.branchId,
        createdByUserId: context.userId,
      })
      .returning({ id: a.id });
    await insertChecklist(tx, context.tenantId, created!.id);
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "admission_application.created",
      resourceType: "admission_application",
      resourceId: created!.id,
      newValues: { source: "direct", status: "in_progress" },
      requestId: context.requestId ?? null,
    });
    return { id: created!.id };
  });
}

/**
 * Starts an application from an enquiry, copying the family's details. One enquiry leads to at most one application.
 * If the enquiry named a branch and program that are still offered, they are chosen already. The enquiry itself is
 * not changed. Needs `admissions.manage` and the enquiry's branch.
 */
export async function convertEnquiry(
  db: Database,
  context: AccessContext,
  enquiryId: string,
): Promise<{ id: string }> {
  assertCan(context, "admissions.manage");
  const id = idSchema.safeParse(enquiryId);
  if (!id.success) throw new EnquiryNotFoundError();
  const enq = schema.admissionEnquiries;
  return db.transaction(async (tx) => {
    const [enquiry] = await tx
      .select({
        id: enq.id,
        branchId: enq.branchId,
        programId: enq.programId,
        childName: enq.childName,
        guardianName: enq.guardianName,
        phone: enq.phone,
        status: enq.status,
      })
      .from(enq)
      .where(and(eq(enq.tenantId, context.tenantId), eq(enq.id, id.data)))
      .for("update");
    if (!enquiry || !branchInScope(context, enquiry.branchId)) {
      throw new EnquiryNotFoundError();
    }
    if (enquiry.status === "spam") throw new EnquiryNotConvertibleError();
    const [existing] = await tx
      .select({ id: a.id })
      .from(a)
      .where(
        and(eq(a.tenantId, context.tenantId), eq(a.enquiryId, enquiry.id)),
      );
    if (existing) throw new ApplicationAlreadyExistsError(existing.id);

    let pairId: string | null = null;
    if (enquiry.branchId && enquiry.programId) {
      const [pair] = await tx
        .select({ id: bp.id })
        .from(bp)
        .where(
          and(
            eq(bp.tenantId, context.tenantId),
            eq(bp.branchId, enquiry.branchId),
            eq(bp.programId, enquiry.programId),
          ),
        );
      if (pair) {
        try {
          pairId = (await lockSelectablePair(tx, context, pair.id)).id;
        } catch (error) {
          if (!(error instanceof BranchProgramUnavailableError)) throw error;
        }
      }
    }
    const [created] = await tx
      .insert(a)
      .values({
        tenantId: context.tenantId,
        enquiryId: enquiry.id,
        applicantName: enquiry.childName,
        guardianName: enquiry.guardianName,
        guardianPhone: enquiry.phone,
        branchId: enquiry.branchId,
        branchProgramId: pairId,
        createdByUserId: context.userId,
      })
      .returning({ id: a.id });
    await insertChecklist(tx, context.tenantId, created!.id);
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "admission_application.created",
      resourceType: "admission_application",
      resourceId: created!.id,
      newValues: {
        source: "enquiry",
        enquiryId: enquiry.id,
        status: "in_progress",
      },
      requestId: context.requestId ?? null,
    });
    return { id: created!.id };
  });
}

// ---------------------------------------------------------------- shared by the other application modules

export type LockedApplication = typeof a.$inferSelect;

/** Loads one application and locks it for the rest of the transaction. In scope, or "not found". */
export async function lockApplication(
  tx: DbTransaction,
  context: AccessContext,
  applicationId: string,
): Promise<LockedApplication> {
  const id = idSchema.safeParse(applicationId);
  if (!id.success) throw new ApplicationNotFoundError();
  const [row] = await tx
    .select()
    .from(a)
    .where(and(eq(a.tenantId, context.tenantId), eq(a.id, id.data)))
    .for("update");
  if (!row || !branchInScope(context, row.branchId)) {
    throw new ApplicationNotFoundError();
  }
  return row;
}

/** Records a status change in the activity log, in the same transaction as the change. */
export async function auditStatusChange(
  tx: DbTransaction,
  context: AccessContext,
  change: {
    applicationId: string;
    from: ApplicationStatus;
    to: ApplicationStatus;
    reason?: string | null;
    extra?: Record<string, unknown>;
  },
): Promise<void> {
  await writeAuditLog(tx, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "admission_application.status_changed",
    resourceType: "admission_application",
    resourceId: change.applicationId,
    previousValues: { status: change.from },
    newValues: { status: change.to, ...change.extra },
    reason: change.reason ?? null,
    requestId: context.requestId ?? null,
  });
}

// ---------------------------------------------------------------- editing

/**
 * Edits the family's details while the application is in progress. Changing the child's name or date of birth
 * sends the duplicate review back to "not yet reviewed", because what was reviewed is no longer what is recorded.
 */
export async function updateApplicationDetails(
  db: Database,
  context: AccessContext,
  applicationId: string,
  input: ApplicationDetailsInput,
): Promise<{ changed: boolean; reviewReset: boolean }> {
  assertCan(context, "admissions.manage");
  const data = applicationDetailsSchema.parse(input);
  return db.transaction(async (tx) => {
    const before = await lockApplication(tx, context, applicationId);
    if (before.status !== "in_progress") {
      throw new InvalidApplicationStepError(
        "The details can only be changed while the application is in progress.",
      );
    }
    const fields = changedFields(
      {
        applicantName: before.applicantName,
        dateOfBirth: before.dateOfBirth,
        guardianName: before.guardianName,
        guardianPhone: before.guardianPhone,
      },
      data,
    );
    if (fields.length === 0) return { changed: false, reviewReset: false };
    const reviewReset =
      before.duplicateReviewStatus !== "pending" &&
      (fields.includes("applicantName") || fields.includes("dateOfBirth"));
    await tx
      .update(a)
      .set({
        applicantName: data.applicantName,
        dateOfBirth: data.dateOfBirth,
        guardianName: data.guardianName,
        guardianPhone: data.guardianPhone,
        ...(reviewReset
          ? {
              duplicateReviewStatus: "pending",
              studentId: null,
              duplicateReviewedByUserId: null,
              duplicateReviewedAt: null,
            }
          : {}),
      })
      .where(eq(a.id, before.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "admission_application.updated",
      resourceType: "admission_application",
      resourceId: before.id,
      newValues: { changedFields: fields, duplicateReviewReset: reviewReset },
      requestId: context.requestId ?? null,
    });
    return { changed: true, reviewReset };
  });
}

/** Chooses the branch and program. It must be offered right now and in this person's branches. */
export async function selectBranchProgram(
  db: Database,
  context: AccessContext,
  applicationId: string,
  branchProgramId: string,
): Promise<{ changed: boolean }> {
  assertCan(context, "admissions.manage");
  const pairId = idSchema.safeParse(branchProgramId);
  if (!pairId.success) throw new BranchProgramUnavailableError();
  return db.transaction(async (tx) => {
    const before = await lockApplication(tx, context, applicationId);
    if (before.status !== "in_progress") {
      throw new InvalidApplicationStepError(
        "The branch and program can only be changed while the application is in progress.",
      );
    }
    const pair = await lockSelectablePair(tx, context, pairId.data);
    if (before.branchProgramId === pair.id) return { changed: false };
    await tx
      .update(a)
      .set({ branchId: pair.branchId, branchProgramId: pair.id })
      .where(eq(a.id, before.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "admission_application.program_selected",
      resourceType: "admission_application",
      resourceId: before.id,
      previousValues: { branchProgramId: before.branchProgramId },
      newValues: { branchProgramId: pair.id },
      requestId: context.requestId ?? null,
    });
    return { changed: true };
  });
}

/** Closes an application that will not go ahead, with a short reason. Possible until the application is enrolled. */
export async function withdrawApplication(
  db: Database,
  context: AccessContext,
  applicationId: string,
  reason: string,
): Promise<void> {
  assertCan(context, "admissions.manage");
  const why = reasonSchema.parse(reason);
  await db.transaction(async (tx) => {
    const before = await lockApplication(tx, context, applicationId);
    if (
      !["in_progress", "pending_approval", "approved"].includes(before.status)
    ) {
      throw new InvalidApplicationStepError(
        "This application is already closed.",
      );
    }
    await tx
      .update(a)
      .set({ status: "withdrawn", decisionReason: why })
      .where(eq(a.id, before.id));
    await auditStatusChange(tx, context, {
      applicationId: before.id,
      from: before.status as ApplicationStatus,
      to: "withdrawn",
      reason: why,
    });
  });
}
