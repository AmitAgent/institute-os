import { and, asc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { EmploymentStatus, StaffType } from "@/lib/db/schema/staff";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  auditBase,
  branchVisibility,
  isUniqueViolation,
} from "@/modules/academics-school/shared";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  changedFields,
  containsPattern,
  normalisePage,
} from "@/modules/students/shared";
import { parseSearch } from "@/modules/students/validators";
import {
  MembershipAlreadyLinkedError,
  MembershipUnavailableError,
  StaffAlreadyLinkedError,
  StaffArchivedError,
  StaffBranchUnavailableError,
  StaffNotFoundError,
} from "./errors";
import { idSchema, staffSchema, type StaffInput } from "./validators";

/**
 * Staff records (Phase 14A, README §12.1, ADR-0015).
 *
 * - Reading needs `staff.read` and shows only staff whose HOME BRANCH is in the person's branches.
 * - Anyone with an active membership may read the ONE record linked to that membership (their own profile), and
 *   nothing else, without `staff.read`.
 * - Changing needs `staff.manage` and access to the home branch (old and new, when it moves).
 * - The institute always comes from the access context. Archiving hides and deletes nothing.
 * - The emergency contact comes only from `getStaff` (the person, or `staff.read` in the home branch), never from a
 *   list (ADR-0108).
 * - The activity log names which fields changed, never their values: staff details are personal data.
 */
export type StaffListItem = {
  id: string;
  fullName: string;
  employmentStatus: EmploymentStatus;
  subjectExpertise: string | null;
  homeBranchName: string;
  linked: boolean;
  archivedAt: Date | null;
  staffType: StaffType | null;
  staffTypeOther: string | null;
};

export type StaffList = {
  items: StaffListItem[];
  page: number;
  hasNext: boolean;
};

export type StaffAccount = {
  membershipId: string;
  name: string;
  email: string;
  active: boolean;
};

export type StaffDetail = {
  id: string;
  fullName: string;
  homeBranchId: string;
  homeBranchName: string;
  employmentStatus: EmploymentStatus;
  subjectExpertise: string | null;
  joinedOn: string | null;
  leftOn: string | null;
  archivedAt: Date | null;
  staffType: StaffType | null;
  staffTypeOther: string | null;
  emergencyContactName: string | null;
  emergencyContactRelation: string | null;
  emergencyContactPhone: string | null;
  account: StaffAccount | null;
  /** True when this record is linked to the person looking at it. */
  isOwn: boolean;
};

export type LinkableAccount = {
  membershipId: string;
  name: string;
  email: string;
};

export const STAFF_PAGE_SIZE = 25;
const MEMBERSHIP_LINK_KEY = "staff_tenant_membership_key";

const s = schema.staff;
const b = schema.branches;
const m = schema.tenantMemberships;
const u = schema.users;

const branchJoin = and(eq(b.tenantId, s.tenantId), eq(b.id, s.homeBranchId));

export async function listStaff(
  db: Database,
  context: AccessContext,
  options: {
    search?: string;
    page?: number;
    includeArchived?: boolean;
    staffType?: StaffType | undefined;
  } = {},
): Promise<StaffList> {
  assertCan(context, "staff.read");
  const page = normalisePage(options.page);
  const search = parseSearch(options.search);
  const rows = await db
    .select({
      id: s.id,
      fullName: s.fullName,
      employmentStatus: s.employmentStatus,
      subjectExpertise: s.subjectExpertise,
      homeBranchName: b.name,
      membershipId: s.membershipId,
      archivedAt: s.archivedAt,
      staffType: s.staffType,
      staffTypeOther: s.staffTypeOther,
    })
    .from(s)
    .innerJoin(b, branchJoin)
    .where(
      and(
        eq(s.tenantId, context.tenantId),
        branchVisibility(context, s.homeBranchId),
        options.includeArchived ? undefined : isNull(s.archivedAt),
        options.staffType ? eq(s.staffType, options.staffType) : undefined,
        search ? ilike(s.fullName, containsPattern(search)) : undefined,
      ),
    )
    .orderBy(asc(s.fullName), asc(s.id))
    .limit(STAFF_PAGE_SIZE + 1)
    .offset((page - 1) * STAFF_PAGE_SIZE);
  return {
    items: rows.slice(0, STAFF_PAGE_SIZE).map(({ membershipId, ...row }) => ({
      ...row,
      employmentStatus: row.employmentStatus as EmploymentStatus,
      linked: membershipId !== null,
    })),
    page,
    hasNext: rows.length > STAFF_PAGE_SIZE,
  };
}

/** Which staff rows this person may open: their own, plus (with `staff.read`) those in their branches. */
function readableBy(context: AccessContext): SQL {
  const own = eq(s.membershipId, context.membershipId);
  if (!can(context, "staff.read")) return own;
  const inBranches = branchVisibility(context, s.homeBranchId);
  return inBranches ? (or(own, inBranches) as SQL) : sql`true`;
}

export async function getStaff(
  db: Database,
  context: AccessContext,
  staffId: string,
): Promise<StaffDetail> {
  const id = idSchema.safeParse(staffId);
  if (!id.success) throw new StaffNotFoundError();
  const [row] = await db
    .select({
      id: s.id,
      fullName: s.fullName,
      homeBranchId: s.homeBranchId,
      homeBranchName: b.name,
      employmentStatus: s.employmentStatus,
      subjectExpertise: s.subjectExpertise,
      joinedOn: s.joinedOn,
      leftOn: s.leftOn,
      archivedAt: s.archivedAt,
      membershipId: s.membershipId,
      staffType: s.staffType,
      staffTypeOther: s.staffTypeOther,
      emergencyContactName: s.emergencyContactName,
      emergencyContactRelation: s.emergencyContactRelation,
      emergencyContactPhone: s.emergencyContactPhone,
      accountName: u.name,
      accountEmail: u.email,
      membershipStatus: m.status,
    })
    .from(s)
    .innerJoin(b, branchJoin)
    .leftJoin(m, and(eq(m.tenantId, s.tenantId), eq(m.id, s.membershipId)))
    .leftJoin(u, eq(u.id, m.userId))
    .where(
      and(
        eq(s.tenantId, context.tenantId),
        eq(s.id, id.data),
        readableBy(context),
      ),
    );
  if (!row) throw new StaffNotFoundError();
  const { membershipId, accountName, accountEmail, membershipStatus, ...rest } =
    row;
  return {
    ...rest,
    employmentStatus: rest.employmentStatus as EmploymentStatus,
    account:
      membershipId && accountEmail !== null
        ? {
            membershipId,
            name: accountName ?? "",
            email: accountEmail,
            active: membershipStatus === "active",
          }
        : null,
    isOwn: membershipId === context.membershipId,
  };
}

/** The staff record linked to the signed-in person in this institute, if there is one and it is not archived. */
export async function getOwnStaffProfileId(
  db: Database,
  context: AccessContext,
): Promise<string | null> {
  const [row] = await db
    .select({ id: s.id })
    .from(s)
    .where(
      and(
        eq(s.tenantId, context.tenantId),
        eq(s.membershipId, context.membershipId),
        isNull(s.archivedAt),
      ),
    );
  return row?.id ?? null;
}

/** Active branches a staff record may be placed in by this person. */
export async function listStaffBranchOptions(
  db: Database,
  context: AccessContext,
): Promise<{ id: string; name: string }[]> {
  assertCan(context, "staff.manage");
  return db
    .select({ id: b.id, name: b.name })
    .from(b)
    .where(
      and(
        eq(b.tenantId, context.tenantId),
        isNull(b.archivedAt),
        branchVisibility(context, b.id),
      ),
    )
    .orderBy(asc(b.name));
}

/** Locks the branch (shared) so it cannot be archived underneath the change, and checks it may be used. */
async function lockBranch(
  tx: DbTransaction,
  context: AccessContext,
  branchId: string,
) {
  const [row] = await tx
    .select({ id: b.id, archivedAt: b.archivedAt })
    .from(b)
    .where(and(eq(b.tenantId, context.tenantId), eq(b.id, branchId)))
    .for("share");
  if (!row || row.archivedAt || !canAccessBranch(context, row.id)) {
    throw new StaffBranchUnavailableError();
  }
}

async function lockStaff(
  tx: DbTransaction,
  context: AccessContext,
  staffId: string,
) {
  const [row] = await tx
    .select()
    .from(s)
    .where(and(eq(s.tenantId, context.tenantId), eq(s.id, staffId)))
    .for("update");
  if (!row || !canAccessBranch(context, row.homeBranchId)) {
    throw new StaffNotFoundError();
  }
  return row;
}

function parseId(staffId: string): string {
  const id = idSchema.safeParse(staffId);
  if (!id.success) throw new StaffNotFoundError();
  return id.data;
}

const toColumns = (data: ReturnType<typeof staffSchema.parse>) => ({
  fullName: data.fullName,
  homeBranchId: data.homeBranchId,
  employmentStatus: data.employmentStatus,
  subjectExpertise: data.subjectExpertise ?? null,
  joinedOn: data.joinedOn ?? null,
  leftOn: data.leftOn ?? null,
  staffType: data.staffType ?? null,
  staffTypeOther:
    data.staffType === "other" ? (data.staffTypeOther ?? null) : null,
  emergencyContactName: data.emergencyContactName ?? null,
  emergencyContactRelation: data.emergencyContactRelation ?? null,
  emergencyContactPhone: data.emergencyContactPhone ?? null,
});

export async function createStaff(
  db: Database,
  context: AccessContext,
  input: StaffInput,
): Promise<{ id: string }> {
  assertCan(context, "staff.manage");
  const data = toColumns(staffSchema.parse(input));
  return db.transaction(async (tx) => {
    await lockBranch(tx, context, data.homeBranchId);
    const [row] = await tx
      .insert(s)
      .values({ tenantId: context.tenantId, ...data })
      .returning({ id: s.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "staff.created",
      resourceType: "staff",
      resourceId: row!.id,
      newValues: {
        homeBranchId: data.homeBranchId,
        employmentStatus: data.employmentStatus,
      },
    });
    return { id: row!.id };
  });
}

export async function updateStaff(
  db: Database,
  context: AccessContext,
  staffId: string,
  input: StaffInput,
): Promise<{ change: "updated" | "none" }> {
  assertCan(context, "staff.manage");
  const id = parseId(staffId);
  const data = toColumns(staffSchema.parse(input));
  return db.transaction(async (tx) => {
    const current = await lockStaff(tx, context, id);
    if (current.archivedAt) throw new StaffArchivedError();
    const before = {
      fullName: current.fullName,
      homeBranchId: current.homeBranchId,
      employmentStatus: current.employmentStatus,
      subjectExpertise: current.subjectExpertise,
      joinedOn: current.joinedOn,
      leftOn: current.leftOn,
      staffType: current.staffType,
      staffTypeOther: current.staffTypeOther,
      emergencyContactName: current.emergencyContactName,
      emergencyContactRelation: current.emergencyContactRelation,
      emergencyContactPhone: current.emergencyContactPhone,
    };
    const fields = changedFields(before, data);
    if (fields.length === 0) return { change: "none" as const };
    if (data.homeBranchId !== current.homeBranchId) {
      await lockBranch(tx, context, data.homeBranchId);
    }
    await tx
      .update(s)
      .set(data)
      .where(and(eq(s.tenantId, context.tenantId), eq(s.id, id)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "staff.updated",
      resourceType: "staff",
      resourceId: id,
      newValues: { fields },
    });
    return { change: "updated" as const };
  });
}

async function setArchived(
  db: Database,
  context: AccessContext,
  staffId: string,
  archive: boolean,
): Promise<{ change: "archived" | "restored" | "none" }> {
  assertCan(context, "staff.manage");
  const id = parseId(staffId);
  return db.transaction(async (tx) => {
    const current = await lockStaff(tx, context, id);
    if (Boolean(current.archivedAt) === archive) {
      return { change: "none" as const };
    }
    if (!archive) await lockBranch(tx, context, current.homeBranchId);
    await tx
      .update(s)
      .set({ archivedAt: archive ? new Date() : null })
      .where(and(eq(s.tenantId, context.tenantId), eq(s.id, id)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: archive ? "staff.archived" : "staff.restored",
      resourceType: "staff",
      resourceId: id,
      previousValues: { archived: !archive },
      newValues: { archived: archive },
    });
    return { change: archive ? ("archived" as const) : ("restored" as const) };
  });
}

export const archiveStaff = (
  db: Database,
  context: AccessContext,
  staffId: string,
) => setArchived(db, context, staffId, true);

export const restoreStaff = (
  db: Database,
  context: AccessContext,
  staffId: string,
) => setArchived(db, context, staffId, false);

/**
 * Accounts that could be linked: ACTIVE memberships of this institute that no staff record uses yet. Memberships are
 * institute-wide, so this lists every such account to whoever holds `staff.manage` (owner only by default).
 */
export async function listLinkableAccounts(
  db: Database,
  context: AccessContext,
): Promise<LinkableAccount[]> {
  assertCan(context, "staff.manage");
  return db
    .select({ membershipId: m.id, name: u.name, email: u.email })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .leftJoin(s, and(eq(s.tenantId, m.tenantId), eq(s.membershipId, m.id)))
    .where(
      and(
        eq(m.tenantId, context.tenantId),
        eq(m.status, "active"),
        isNull(s.id),
      ),
    )
    .orderBy(asc(u.name), asc(u.email));
}

/** Links a staff record to an existing, active membership of this institute. One account per staff record. */
export async function linkStaffAccount(
  db: Database,
  context: AccessContext,
  staffId: string,
  membershipId: string,
): Promise<{ change: "linked" }> {
  assertCan(context, "staff.manage");
  const id = parseId(staffId);
  const membershipKey = idSchema.safeParse(membershipId);
  if (!membershipKey.success) throw new MembershipUnavailableError();
  try {
    return await db.transaction(async (tx) => {
      const current = await lockStaff(tx, context, id);
      if (current.archivedAt) throw new StaffArchivedError();
      if (current.membershipId) throw new StaffAlreadyLinkedError();
      const [membership] = await tx
        .select({ id: m.id, status: m.status })
        .from(m)
        .where(
          and(eq(m.tenantId, context.tenantId), eq(m.id, membershipKey.data)),
        )
        .for("share");
      if (!membership || membership.status !== "active") {
        throw new MembershipUnavailableError();
      }
      await tx
        .update(s)
        .set({ membershipId: membership.id })
        .where(and(eq(s.tenantId, context.tenantId), eq(s.id, id)));
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "staff.account_linked",
        resourceType: "staff",
        resourceId: id,
        newValues: { membershipId: membership.id },
      });
      return { change: "linked" as const };
    });
  } catch (error) {
    if (isUniqueViolation(error, MEMBERSHIP_LINK_KEY)) {
      throw new MembershipAlreadyLinkedError();
    }
    throw error;
  }
}

export async function unlinkStaffAccount(
  db: Database,
  context: AccessContext,
  staffId: string,
): Promise<{ change: "unlinked" | "none" }> {
  assertCan(context, "staff.manage");
  const id = parseId(staffId);
  return db.transaction(async (tx) => {
    const current = await lockStaff(tx, context, id);
    if (!current.membershipId) return { change: "none" as const };
    await tx
      .update(s)
      .set({ membershipId: null })
      .where(and(eq(s.tenantId, context.tenantId), eq(s.id, id)));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "staff.account_unlinked",
      resourceType: "staff",
      resourceId: id,
      previousValues: { membershipId: current.membershipId },
    });
    return { change: "unlinked" as const };
  });
}
