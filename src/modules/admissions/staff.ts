import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { EnquiryStatus } from "@/lib/db/schema/admissions";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ENQUIRY_PAGE_SIZE } from "./constants";
import { EnquiryNotFoundError } from "./errors";
import { enquiryIdSchema, enquiryStatusSchema } from "./validators";

/**
 * Staff reading and managing admission enquiries (Phase 09, ADR-0008). Every function takes an AccessContext;
 * the institute comes from it (the server's own resolution of the request), never from the input, and every
 * query filters by it.
 *
 *  - Reading needs `admissions.read`; changing a status needs `admissions.manage`.
 *  - Branch scope: a person limited to some branches sees only enquiries for those branches. An enquiry that
 *    names no branch belongs to the whole institute and is shown only to people with all-branch scope.
 *    A limited person with no branches sees nothing (fail closed).
 *  - An enquiry outside someone's scope, in another institute, or that does not exist all give the same
 *    "not found", so ids reveal nothing.
 *  - The only change staff can make is the status (a database trigger enforces it). It is audited with the
 *    old and new status and the enquiry id, never the family's details.
 */
export type EnquirySummary = {
  id: string;
  childName: string;
  guardianName: string;
  status: EnquiryStatus;
  branchName: string | null;
  programName: string | null;
  createdAt: Date;
};

export type EnquiryDetail = EnquirySummary & {
  phone: string;
  message: string | null;
  source: string;
  consentNoticeText: string;
  updatedAt: Date;
};

const selection = {
  id: schema.admissionEnquiries.id,
  branchId: schema.admissionEnquiries.branchId,
  childName: schema.admissionEnquiries.childName,
  guardianName: schema.admissionEnquiries.guardianName,
  phone: schema.admissionEnquiries.phone,
  message: schema.admissionEnquiries.message,
  status: schema.admissionEnquiries.status,
  source: schema.admissionEnquiries.source,
  consentNoticeText: schema.admissionEnquiries.consentNoticeText,
  createdAt: schema.admissionEnquiries.createdAt,
  updatedAt: schema.admissionEnquiries.updatedAt,
  branchName: schema.branches.name,
  programName: schema.programs.name,
};

type Row = {
  id: string;
  branchId: string | null;
  childName: string;
  guardianName: string;
  phone: string;
  message: string | null;
  status: string;
  source: string;
  consentNoticeText: string;
  createdAt: Date;
  updatedAt: Date;
  branchName: string | null;
  programName: string | null;
};

/** The same rule as `scopeFilter`, for one row already in hand. */
function inScope(context: AccessContext, branchId: string | null): boolean {
  if (hasAllBranches(context)) return true;
  return branchId !== null && canAccessBranch(context, branchId);
}

/** SQL for "only the enquiries this person may see", or null when they may see all of them. */
function scopeFilter(context: AccessContext): SQL | null {
  const scope = context.branchScope;
  if (scope.kind === "all") return null;
  const ids = [...scope.branchIds];
  return ids.length === 0
    ? sql`false`
    : inArray(schema.admissionEnquiries.branchId, ids);
}

function baseQuery(db: Database) {
  return db
    .select(selection)
    .from(schema.admissionEnquiries)
    .leftJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, schema.admissionEnquiries.tenantId),
        eq(schema.branches.id, schema.admissionEnquiries.branchId),
      ),
    )
    .leftJoin(
      schema.programs,
      and(
        eq(schema.programs.tenantId, schema.admissionEnquiries.tenantId),
        eq(schema.programs.id, schema.admissionEnquiries.programId),
      ),
    );
}

const summaryOf = (row: Row): EnquirySummary => ({
  id: row.id,
  childName: row.childName,
  guardianName: row.guardianName,
  status: row.status as EnquiryStatus,
  branchName: row.branchName,
  programName: row.programName,
  createdAt: row.createdAt,
});

export type EnquiryList = {
  items: EnquirySummary[];
  page: number;
  hasNext: boolean;
};

/** Newest first. `status` filters; `page` starts at 1. A bad status or page falls back to all / the first page. */
export async function listEnquiries(
  db: Database,
  context: AccessContext,
  options: { status?: string; page?: number } = {},
): Promise<EnquiryList> {
  assertCan(context, "admissions.read");
  const status = enquiryStatusSchema.safeParse(options.status);
  const page =
    Number.isInteger(options.page) && (options.page as number) >= 1
      ? Math.min(options.page as number, 10_000)
      : 1;
  const filters = [eq(schema.admissionEnquiries.tenantId, context.tenantId)];
  if (status.success) {
    filters.push(eq(schema.admissionEnquiries.status, status.data));
  }
  const scope = scopeFilter(context);
  if (scope) filters.push(scope);

  const rows = await baseQuery(db)
    .where(and(...filters))
    .orderBy(
      desc(schema.admissionEnquiries.createdAt),
      desc(schema.admissionEnquiries.id),
    )
    .limit(ENQUIRY_PAGE_SIZE + 1)
    .offset((page - 1) * ENQUIRY_PAGE_SIZE);
  return {
    items: rows.slice(0, ENQUIRY_PAGE_SIZE).map(summaryOf),
    page,
    hasNext: rows.length > ENQUIRY_PAGE_SIZE,
  };
}

export async function getEnquiry(
  db: Database,
  context: AccessContext,
  enquiryId: string,
): Promise<EnquiryDetail> {
  assertCan(context, "admissions.read");
  const id = enquiryIdSchema.safeParse(enquiryId);
  if (!id.success) throw new EnquiryNotFoundError();
  const [row] = await baseQuery(db).where(
    and(
      eq(schema.admissionEnquiries.tenantId, context.tenantId),
      eq(schema.admissionEnquiries.id, id.data),
    ),
  );
  if (!row || !inScope(context, row.branchId)) throw new EnquiryNotFoundError();
  return {
    ...summaryOf(row),
    phone: row.phone,
    message: row.message,
    source: row.source,
    consentNoticeText: row.consentNoticeText,
    updatedAt: row.updatedAt,
  };
}

export async function setEnquiryStatus(
  db: Database,
  context: AccessContext,
  enquiryId: string,
  status: string,
): Promise<{ changed: boolean }> {
  assertCan(context, "admissions.manage");
  const next = enquiryStatusSchema.parse(status);
  const id = enquiryIdSchema.safeParse(enquiryId);
  if (!id.success) throw new EnquiryNotFoundError();
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        id: schema.admissionEnquiries.id,
        branchId: schema.admissionEnquiries.branchId,
        status: schema.admissionEnquiries.status,
      })
      .from(schema.admissionEnquiries)
      .where(
        and(
          eq(schema.admissionEnquiries.tenantId, context.tenantId),
          eq(schema.admissionEnquiries.id, id.data),
        ),
      )
      .for("update");
    if (!before || !inScope(context, before.branchId)) {
      throw new EnquiryNotFoundError();
    }
    if (before.status === next) return { changed: false };
    await tx
      .update(schema.admissionEnquiries)
      .set({ status: next })
      .where(eq(schema.admissionEnquiries.id, before.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "admission_enquiry.status_changed",
      resourceType: "admission_enquiry",
      resourceId: before.id,
      previousValues: { status: before.status },
      newValues: { status: next },
      requestId: context.requestId ?? null,
    });
    return { changed: true };
  });
}
