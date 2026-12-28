import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { GuardianAccessArea } from "@/lib/db/schema/students";
import { writeAuditLog, writeAuditLogs } from "@/modules/audit";
import { isUniqueViolation } from "@/modules/academics-school/shared";
import {
  grantParentPortalMembership,
  removeParentPortalMembership,
} from "@/modules/identity-access/memberships";
import { emailSchema } from "@/modules/identity-access/password-policy";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { listStudentsGuardianMayAccess } from "./access";
import { GuardianNotFoundError } from "./errors";
import { idSchema } from "./validators";

/**
 * Parent-portal access for a guardian (Phase 19A.1, ADR-0024). The institute chose email + password sign-in.
 *
 * Staff with `guardians.portal` (and every branch) give a guardian a login by entering the guardian's email:
 * - the guardian must have at least one VERIFIED, non-revoked link to a student (the rule in `./access`);
 * - the account is found by email or created WITHOUT a password; the guardian chooses one through a one-time
 *   setup link, which is the password-reset link (single use, one hour), so staff never know the password;
 * - the account gets a membership of THIS institute with only the `parent` role, and the guardian row points at
 *   that membership. Nothing in the request body ever says which guardian a signed-in person is.
 *
 * Removing access clears the link and removes the `parent` role; if the membership then has no role at all, it is
 * revoked. Access is read from the database on every request, so this takes effect at once.
 */

export class GuardianNotVerifiedError extends Error {
  constructor() {
    super(
      "This guardian has no verified link to a student yet. Verify a link first.",
    );
    this.name = "GuardianNotVerifiedError";
  }
}
export class GuardianAlreadyHasPortalError extends Error {
  constructor() {
    super("This guardian already has parent-portal access.");
    this.name = "GuardianAlreadyHasPortalError";
  }
}
/** The email belongs to an account whose access to this institute was removed, or to another guardian. */
export class PortalAccountUnavailableError extends Error {
  constructor() {
    super(
      "This email cannot be used here. It may belong to another guardian or to an account whose access was removed. Ask the owner.",
    );
    this.name = "PortalAccountUnavailableError";
  }
}

/** What the setup step needs from the sign-in system. Injected so the service has no web dependency. */
export type PortalAccounts = {
  /** The user with this (normalised) email, created without a password if there is none. */
  findOrCreateUser(input: {
    email: string;
    name: string;
  }): Promise<{ id: string; created: boolean }>;
  /** Sends the one-time "choose your password" link to the email. */
  sendSetupLink(email: string): Promise<void>;
};

const createSchema = z.object({ email: emailSchema });

const g = schema.guardians;
const memberships = schema.tenantMemberships;

async function guardianRow(
  db: Database,
  context: AccessContext,
  guardianId: string,
) {
  const id = idSchema.safeParse(guardianId);
  if (!id.success) throw new GuardianNotFoundError();
  const [row] = await db
    .select({ id: g.id, fullName: g.fullName, membershipId: g.membershipId })
    .from(g)
    .where(and(eq(g.tenantId, context.tenantId), eq(g.id, id.data)));
  if (!row) throw new GuardianNotFoundError();
  return row;
}

export type GuardianPortalAccess =
  | { status: "none"; mayCreate: boolean }
  | { status: "active"; email: string; membershipId: string };

/** The guardian's portal status for the guardian page. */
export async function getGuardianPortalAccess(
  db: Database,
  context: AccessContext,
  guardianId: string,
): Promise<GuardianPortalAccess> {
  assertCanAcrossAllBranches(context, "guardians.portal");
  const guardian = await guardianRow(db, context, guardianId);
  if (!guardian.membershipId) {
    const children = await listStudentsGuardianMayAccess(db, {
      tenantId: context.tenantId,
      guardianId: guardian.id,
    });
    return { status: "none", mayCreate: children.length > 0 };
  }
  const [row] = await db
    .select({ email: schema.users.email })
    .from(memberships)
    .innerJoin(schema.users, eq(schema.users.id, memberships.userId))
    .where(
      and(
        eq(memberships.tenantId, context.tenantId),
        eq(memberships.id, guardian.membershipId),
      ),
    );
  return {
    status: "active",
    email: row?.email ?? "",
    membershipId: guardian.membershipId,
  };
}

/**
 * Gives the guardian a parent-portal login for `email` and sends the setup link. Returns whether a new account was
 * made. The same answer and the same email go out whether or not the address already had an account elsewhere.
 */
export async function createGuardianPortalAccess(
  db: Database,
  context: AccessContext,
  accounts: PortalAccounts,
  guardianId: string,
  input: { email: string },
  /**
   * For many at once (./guardian-access): no email is sent now, `areas` is what the guardian may see of a child for whom
   * nothing was chosen yet, and an account that already belongs to somebody in this institute is refused, because
   * nobody typed this address for this guardian.
   */
  later?: { areas: GuardianAccessArea[] },
): Promise<{ change: "created" }> {
  assertCanAcrossAllBranches(context, "guardians.portal");
  const { email } = createSchema.parse(input);
  const guardian = await guardianRow(db, context, guardianId);
  if (guardian.membershipId) throw new GuardianAlreadyHasPortalError();
  const children = await listStudentsGuardianMayAccess(db, {
    tenantId: context.tenantId,
    guardianId: guardian.id,
  });
  if (children.length === 0) throw new GuardianNotVerifiedError();

  const user = await accounts.findOrCreateUser({
    email,
    name: guardian.fullName,
  });
  // Never bring back a removed membership: it could carry old staff roles (memberships.ts refuses it).
  const [existing] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.tenantId, context.tenantId),
        eq(memberships.userId, user.id),
      ),
    );
  if (existing && later) throw new PortalAccountUnavailableError();
  if (existing) {
    const [other] = await db
      .select({ id: g.id })
      .from(g)
      .where(
        and(eq(g.tenantId, context.tenantId), eq(g.membershipId, existing.id)),
      );
    if (other) throw new PortalAccountUnavailableError();
  }
  const granted = await grantParentPortalMembership(db, context, user.id);
  if (granted.status !== "granted") throw new PortalAccountUnavailableError();
  const { membershipId } = granted;
  await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ membershipId: g.membershipId })
      .from(g)
      .where(and(eq(g.tenantId, context.tenantId), eq(g.id, guardian.id)))
      .for("update");
    if (locked?.membershipId) throw new GuardianAlreadyHasPortalError();
    try {
      await tx
        .update(g)
        .set({ membershipId })
        .where(and(eq(g.tenantId, context.tenantId), eq(g.id, guardian.id)));
    } catch (error) {
      if (isUniqueViolation(error, "guardians_tenant_membership_key")) {
        throw new PortalAccountUnavailableError();
      }
      throw error;
    }
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      requestId: context.requestId,
      action: "guardian.portal_access_created",
      resourceType: "guardian",
      resourceId: guardian.id,
      newValues: {
        membershipId,
        accountCreated: user.created,
        ...(later ? { invite: "later" } : {}),
      },
    });
    if (later && later.areas.length > 0) {
      const l = schema.studentGuardians;
      const opened = await tx
        .update(l)
        .set({ permittedAccess: later.areas })
        .where(
          and(
            eq(l.tenantId, context.tenantId),
            eq(l.guardianId, guardian.id),
            eq(l.verificationStatus, "verified"),
            eq(l.accessStatus, "active"),
            eq(l.permittedAccess, []),
          ),
        )
        .returning({ id: l.id });
      await writeAuditLogs(
        tx,
        opened.map(({ id }) => ({
          tenantId: context.tenantId,
          actorUserId: context.userId,
          source: "app" as const,
          requestId: context.requestId ?? null,
          action: "student_guardian.updated",
          resourceType: "student_guardian",
          resourceId: id,
          newValues: {
            changedFields: ["permittedAccess"],
            permittedAccess: later.areas,
          },
        })),
      );
    }
  });
  if (!later) await accounts.sendSetupLink(email);
  return { change: "created" };
}

/** Takes the guardian's portal access away. */
export async function revokeGuardianPortalAccess(
  db: Database,
  context: AccessContext,
  guardianId: string,
): Promise<{ change: "revoked" | "none" }> {
  assertCanAcrossAllBranches(context, "guardians.portal");
  const guardian = await guardianRow(db, context, guardianId);
  const membershipId = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ membershipId: g.membershipId })
      .from(g)
      .where(and(eq(g.tenantId, context.tenantId), eq(g.id, guardian.id)))
      .for("update");
    if (!locked?.membershipId) return null;
    await tx
      .update(g)
      .set({ membershipId: null })
      .where(and(eq(g.tenantId, context.tenantId), eq(g.id, guardian.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      requestId: context.requestId,
      action: "guardian.portal_access_revoked",
      resourceType: "guardian",
      resourceId: guardian.id,
      previousValues: { membershipId: locked.membershipId },
    });
    return locked.membershipId;
  });
  if (!membershipId) return { change: "none" };
  await removeParentPortalMembership(db, context, membershipId);
  return { change: "revoked" };
}
