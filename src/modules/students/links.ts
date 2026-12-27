import { and, asc, eq } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type {
  AccessStatus,
  GuardianAccessArea,
  GuardianRelationship,
  VerificationMethod,
  VerificationStatus,
} from "@/lib/db/schema/students";
import {
  writeAuditLog,
  type DbExecutor,
  type DbTransaction,
} from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { linkGrantsAccess } from "./access";
import {
  DuplicateLinkError,
  GuardianNotFoundError,
  LastGuardianError,
  LinkNotFoundError,
  StudentNotFoundError,
} from "./errors";
import { changedFields, seesPeopleRecords } from "./shared";
import {
  idSchema,
  linkDetailsSchema,
  revokeReasonSchema,
  verificationMethodSchema,
  type LinkDetailsInput,
} from "./validators";

/**
 * Links between students and guardians (Phase 10, ADR-0009). A link is where trust lives, so it has three
 * separate steps with separate permissions:
 *
 *   linking   (`guardians.manage`)  records that someone CLAIMS to be a student's guardian. Grants nothing.
 *   verifying (`guardians.verify`)  staff confirm the relationship (in person, by a document, or otherwise).
 *   revoking  (`guardians.verify`)  withdraws access, with a reason. Verifying again restores it.
 *
 * `linkGrantsAccess` (./access) is the one rule for "does this link let a parent in": verified AND not revoked.
 * Changing the relationship of a verified link sends it back to unverified, because what was checked is no
 * longer what is recorded. Every change is audited with ids and field names only.
 */
export type LinkView = {
  id: string;
  studentId: string;
  guardianId: string;
  relationshipType: GuardianRelationship;
  verificationStatus: VerificationStatus;
  verificationMethod: VerificationMethod | null;
  verifiedAt: Date | null;
  accessStatus: AccessStatus;
  revokedAt: Date | null;
  isPrimaryContact: boolean;
  mayReceiveMessages: boolean;
  mayAppearInPromos: boolean;
  permittedAccess: GuardianAccessArea[];
  /** True only when verified and not revoked. */
  grantsAccess: boolean;
  createdAt: Date;
};

/** A link as shown on a student's page: it names the guardian. Needs `guardians.read`. */
export type StudentLinkView = LinkView & {
  guardianName: string;
  guardianPhone: string;
};

/** A link as shown on a guardian's page: it names the student. Needs `guardians.read` and `students.read`. */
export type GuardianLinkView = LinkView & { studentName: string };

const links = schema.studentGuardians;

const linkColumns = {
  id: links.id,
  studentId: links.studentId,
  guardianId: links.guardianId,
  relationshipType: links.relationshipType,
  verificationStatus: links.verificationStatus,
  verificationMethod: links.verificationMethod,
  verifiedAt: links.verifiedAt,
  accessStatus: links.accessStatus,
  revokedAt: links.revokedAt,
  isPrimaryContact: links.isPrimaryContact,
  mayReceiveMessages: links.mayReceiveMessages,
  mayAppearInPromos: links.mayAppearInPromos,
  permittedAccess: links.permittedAccess,
  createdAt: links.createdAt,
};

type LinkRow = {
  id: string;
  studentId: string;
  guardianId: string;
  relationshipType: string;
  verificationStatus: string;
  verificationMethod: string | null;
  verifiedAt: Date | null;
  accessStatus: string;
  revokedAt: Date | null;
  isPrimaryContact: boolean;
  mayReceiveMessages: boolean;
  mayAppearInPromos: boolean;
  permittedAccess: string[];
  createdAt: Date;
};

const viewOf = (row: LinkRow): LinkView => ({
  id: row.id,
  studentId: row.studentId,
  guardianId: row.guardianId,
  relationshipType: row.relationshipType as GuardianRelationship,
  verificationStatus: row.verificationStatus as VerificationStatus,
  verificationMethod: row.verificationMethod as VerificationMethod | null,
  verifiedAt: row.verifiedAt,
  accessStatus: row.accessStatus as AccessStatus,
  revokedAt: row.revokedAt,
  isPrimaryContact: row.isPrimaryContact,
  mayReceiveMessages: row.mayReceiveMessages,
  mayAppearInPromos: row.mayAppearInPromos,
  permittedAccess: row.permittedAccess as GuardianAccessArea[],
  grantsAccess: linkGrantsAccess(row),
  createdAt: row.createdAt,
});

export async function listLinksForStudent(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<StudentLinkView[]> {
  assertCan(context, "guardians.read");
  const id = idSchema.safeParse(studentId);
  if (!id.success || !seesPeopleRecords(context))
    throw new StudentNotFoundError();
  await requireStudent(db, context.tenantId, id.data);
  const rows = await db
    .select({
      ...linkColumns,
      guardianName: schema.guardians.fullName,
      guardianPhone: schema.guardians.phone,
    })
    .from(links)
    .innerJoin(
      schema.guardians,
      and(
        eq(schema.guardians.tenantId, links.tenantId),
        eq(schema.guardians.id, links.guardianId),
      ),
    )
    .where(
      and(eq(links.tenantId, context.tenantId), eq(links.studentId, id.data)),
    )
    .orderBy(asc(links.createdAt), asc(links.id));
  return rows.map((row) => ({
    ...viewOf(row),
    guardianName: row.guardianName,
    guardianPhone: row.guardianPhone,
  }));
}

export async function listLinksForGuardian(
  db: Database,
  context: AccessContext,
  guardianId: string,
): Promise<GuardianLinkView[]> {
  assertCan(context, "guardians.read");
  assertCan(context, "students.read");
  const id = idSchema.safeParse(guardianId);
  if (!id.success || !seesPeopleRecords(context))
    throw new GuardianNotFoundError();
  await requireGuardian(db, context.tenantId, id.data);
  const rows = await db
    .select({ ...linkColumns, studentName: schema.students.fullName })
    .from(links)
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, links.tenantId),
        eq(schema.students.id, links.studentId),
      ),
    )
    .where(
      and(eq(links.tenantId, context.tenantId), eq(links.guardianId, id.data)),
    )
    .orderBy(asc(links.createdAt), asc(links.id));
  return rows.map((row) => ({ ...viewOf(row), studentName: row.studentName }));
}

/**
 * Record that a guardian is (claimed to be) linked to a student. The link starts unverified and active, so it
 * grants nothing yet. Cross-institute ids give "not found"; linking twice gives `DuplicateLinkError`.
 */
export async function linkGuardian(
  db: Database,
  context: AccessContext,
  input: { studentId: string; guardianId: string; details: LinkDetailsInput },
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, "guardians.manage");
  assertCan(context, "students.read");
  const details = linkDetailsSchema.parse(input.details);
  const studentId = idSchema.safeParse(input.studentId);
  const guardianId = idSchema.safeParse(input.guardianId);
  if (!studentId.success) throw new StudentNotFoundError();
  if (!guardianId.success) throw new GuardianNotFoundError();
  return db.transaction(async (tx) => {
    await requireStudent(tx, context.tenantId, studentId.data);
    await requireGuardian(tx, context.tenantId, guardianId.data);
    return insertLink(tx, context, {
      studentId: studentId.data,
      guardianId: guardianId.data,
      details,
    });
  });
}

/** Insert one unverified link and its audit row. Used by `linkGuardian` and by creating a guardian from a student's page. */
export async function insertLink(
  tx: DbTransaction,
  context: AccessContext,
  input: {
    studentId: string;
    guardianId: string;
    details: ReturnType<typeof linkDetailsSchema.parse>;
  },
): Promise<{ id: string }> {
  const [created] = await tx
    .insert(links)
    .values({
      tenantId: context.tenantId,
      studentId: input.studentId,
      guardianId: input.guardianId,
      relationshipType: input.details.relationshipType,
      isPrimaryContact: input.details.isPrimaryContact,
      mayReceiveMessages: input.details.mayReceiveMessages,
      mayAppearInPromos: input.details.mayAppearInPromos,
      permittedAccess: input.details.permittedAccess,
    })
    .onConflictDoNothing({
      target: [links.tenantId, links.studentId, links.guardianId],
    })
    .returning({ id: links.id });
  if (!created) throw new DuplicateLinkError();
  await writeAuditLog(tx, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "student_guardian.linked",
    resourceType: "student_guardian",
    resourceId: created.id,
    newValues: {
      studentId: input.studentId,
      guardianId: input.guardianId,
      relationshipType: input.details.relationshipType,
      verificationStatus: "unverified",
    },
    requestId: context.requestId ?? null,
  });
  return { id: created.id };
}

/**
 * Change the relationship, contact preferences or permitted areas of a link. Changing the RELATIONSHIP of a
 * verified link sends it back to unverified: staff checked a different claim.
 */
export async function updateLinkDetails(
  db: Database,
  context: AccessContext,
  linkId: string,
  input: LinkDetailsInput,
): Promise<{ changed: boolean; verificationReset: boolean }> {
  assertCanAcrossAllBranches(context, "guardians.manage");
  const details = linkDetailsSchema.parse(input);
  const id = idSchema.safeParse(linkId);
  if (!id.success) throw new LinkNotFoundError();
  return db.transaction(async (tx) => {
    const before = await lockLink(tx, context.tenantId, id.data);
    const fields = changedFields(
      {
        relationshipType: before.relationshipType,
        isPrimaryContact: before.isPrimaryContact,
        mayReceiveMessages: before.mayReceiveMessages,
        mayAppearInPromos: before.mayAppearInPromos,
        permittedAccess: [...before.permittedAccess].sort(),
      },
      {
        relationshipType: details.relationshipType,
        isPrimaryContact: details.isPrimaryContact,
        mayReceiveMessages: details.mayReceiveMessages,
        mayAppearInPromos: details.mayAppearInPromos,
        permittedAccess: [...details.permittedAccess].sort(),
      },
    );
    if (fields.length === 0)
      return { changed: false, verificationReset: false };
    const verificationReset =
      fields.includes("relationshipType") &&
      before.verificationStatus === "verified";
    await tx
      .update(links)
      .set({
        relationshipType: details.relationshipType,
        isPrimaryContact: details.isPrimaryContact,
        mayReceiveMessages: details.mayReceiveMessages,
        mayAppearInPromos: details.mayAppearInPromos,
        permittedAccess: details.permittedAccess,
        ...(verificationReset
          ? {
              verificationStatus: "unverified",
              verificationMethod: null,
              verifiedByUserId: null,
              verifiedAt: null,
            }
          : {}),
      })
      .where(eq(links.id, before.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "student_guardian.updated",
      resourceType: "student_guardian",
      resourceId: before.id,
      previousValues: verificationReset
        ? { verificationStatus: "verified" }
        : null,
      newValues: {
        changedFields: fields,
        // Consent to be shown in public is recorded with its answer, not only that it changed.
        ...(fields.includes("mayAppearInPromos")
          ? { mayAppearInPromos: details.mayAppearInPromos }
          : {}),
        ...(verificationReset ? { verificationStatus: "unverified" } : {}),
      },
      requestId: context.requestId ?? null,
    });
    return { changed: true, verificationReset };
  });
}

/**
 * Staff confirm the relationship. This is the only thing that makes a link grant access. Verifying a REVOKED
 * link confirms it again and restores access. Nothing happens (and nothing is logged) if it already grants access.
 */
export async function verifyLink(
  db: Database,
  context: AccessContext,
  linkId: string,
  method: string,
): Promise<{ changed: boolean }> {
  assertCanAcrossAllBranches(context, "guardians.verify");
  const chosen = verificationMethodSchema.parse(method);
  const id = idSchema.safeParse(linkId);
  if (!id.success) throw new LinkNotFoundError();
  return db.transaction(async (tx) => {
    const before = await lockLink(tx, context.tenantId, id.data);
    if (linkGrantsAccess(before)) return { changed: false };
    await tx
      .update(links)
      .set({
        verificationStatus: "verified",
        verificationMethod: chosen,
        verifiedByUserId: context.userId,
        verifiedAt: new Date(),
        accessStatus: "active",
        revokedByUserId: null,
        revokedAt: null,
      })
      .where(eq(links.id, before.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "student_guardian.verified",
      resourceType: "student_guardian",
      resourceId: before.id,
      previousValues: {
        verificationStatus: before.verificationStatus,
        accessStatus: before.accessStatus,
      },
      newValues: {
        verificationStatus: "verified",
        accessStatus: "active",
        method: chosen,
      },
      requestId: context.requestId ?? null,
    });
    return { changed: true };
  });
}

/** Withdraw a link's access. A reason is required and goes into the activity log. Revoking twice changes nothing. */
export async function revokeLink(
  db: Database,
  context: AccessContext,
  linkId: string,
  reason: string,
): Promise<{ changed: boolean }> {
  assertCanAcrossAllBranches(context, "guardians.verify");
  const why = revokeReasonSchema.parse(reason);
  const id = idSchema.safeParse(linkId);
  if (!id.success) throw new LinkNotFoundError();
  return db.transaction(async (tx) => {
    const before = await lockLink(tx, context.tenantId, id.data);
    if (before.accessStatus === "revoked") return { changed: false };
    // A student must keep at least one guardian who can see their information. Every link of this student is
    // locked first, so two people revoking two guardians at the same moment cannot both pass this check.
    if (linkGrantsAccess(before)) {
      const siblings = await tx
        .select({
          id: links.id,
          verificationStatus: links.verificationStatus,
          accessStatus: links.accessStatus,
        })
        .from(links)
        .where(
          and(
            eq(links.tenantId, context.tenantId),
            eq(links.studentId, before.studentId),
          ),
        )
        .for("update");
      const someoneElse = siblings.some(
        (row) => row.id !== before.id && linkGrantsAccess(row),
      );
      if (!someoneElse) throw new LastGuardianError();
    }
    await tx
      .update(links)
      .set({
        accessStatus: "revoked",
        revokedByUserId: context.userId,
        revokedAt: new Date(),
        // Giving the link back later must not bring this consent back with it.
        mayAppearInPromos: false,
      })
      .where(eq(links.id, before.id));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "student_guardian.revoked",
      resourceType: "student_guardian",
      resourceId: before.id,
      previousValues: {
        verificationStatus: before.verificationStatus,
        accessStatus: before.accessStatus,
      },
      newValues: { accessStatus: "revoked" },
      reason: why,
      requestId: context.requestId ?? null,
    });
    return { changed: true };
  });
}

async function lockLink(tx: DbTransaction, tenantId: string, linkId: string) {
  const [row] = await tx
    .select({
      id: links.id,
      studentId: links.studentId,
      relationshipType: links.relationshipType,
      verificationStatus: links.verificationStatus,
      accessStatus: links.accessStatus,
      isPrimaryContact: links.isPrimaryContact,
      mayReceiveMessages: links.mayReceiveMessages,
      mayAppearInPromos: links.mayAppearInPromos,
      permittedAccess: links.permittedAccess,
    })
    .from(links)
    .where(and(eq(links.tenantId, tenantId), eq(links.id, linkId)))
    .for("update");
  if (!row) throw new LinkNotFoundError();
  return row;
}

async function requireStudent(
  executor: DbExecutor,
  tenantId: string,
  studentId: string,
) {
  const [row] = await executor
    .select({ id: schema.students.id })
    .from(schema.students)
    .where(
      and(
        eq(schema.students.tenantId, tenantId),
        eq(schema.students.id, studentId),
      ),
    );
  if (!row) throw new StudentNotFoundError();
}

async function requireGuardian(
  executor: DbExecutor,
  tenantId: string,
  guardianId: string,
) {
  const [row] = await executor
    .select({ id: schema.guardians.id })
    .from(schema.guardians)
    .where(
      and(
        eq(schema.guardians.tenantId, tenantId),
        eq(schema.guardians.id, guardianId),
      ),
    );
  if (!row) throw new GuardianNotFoundError();
}
