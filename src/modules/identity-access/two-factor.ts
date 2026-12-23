import { and, eq, inArray } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";

/**
 * Two-factor sign-in (Phase 56, ADR-0084). Anyone may turn it on for their own login at /account/security. When the
 * institute switches `identity.two_factor_required` on, members holding the owner or principal role cannot use any
 * admin page or API until they have; only that page stays open to them. Users are global, so the rule is checked per
 * institute and per request.
 */
export const TWO_FACTOR_FLAG = "identity.two_factor_required" as const;
export const TWO_FACTOR_ROLES = ["owner", "principal"] as const;
export const SECURITY_PATH = "/account/security";

/** Does this membership hold a role for which the institute requires two-factor? */
export async function holdsTwoFactorRole(
  db: Database,
  tenantId: string,
  membershipId: string,
): Promise<boolean> {
  const r = schema.roles;
  const a = schema.userRoleAssignments;
  const rows = await db
    .select({ key: r.key })
    .from(a)
    .innerJoin(r, and(eq(r.tenantId, a.tenantId), eq(r.id, a.roleId)))
    .where(
      and(
        eq(a.tenantId, tenantId),
        eq(a.membershipId, membershipId),
        inArray(r.key, [...TWO_FACTOR_ROLES]),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** True when this request must set up two-factor before doing anything else in the admin site. */
export async function twoFactorMissing(
  db: Database,
  input: { tenantId: string; membershipId: string; twoFactorEnabled: boolean },
): Promise<boolean> {
  if (input.twoFactorEnabled) return false;
  if (!(await isFeatureEnabled(db, input.tenantId, TWO_FACTOR_FLAG)))
    return false;
  return holdsTwoFactorRole(db, input.tenantId, input.membershipId);
}

/**
 * Provider support (a lost phone and lost backup codes): remove a user's authenticator so they sign in with their
 * password and set it up again. Audited in every institute the user belongs to, as a script.
 */
export async function resetTwoFactor(
  db: Database,
  email: string,
  note: string,
): Promise<boolean> {
  const [user] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, email.trim().toLowerCase()));
  if (!user) return false;
  await db.transaction(async (tx) => {
    await tx
      .delete(schema.twoFactors)
      .where(eq(schema.twoFactors.userId, user.id));
    await tx
      .update(schema.users)
      .set({ twoFactorEnabled: false })
      .where(eq(schema.users.id, user.id));
    // Every session ends, so the next sign-in is a fresh one.
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
    const memberships = await tx
      .select({ tenantId: schema.tenantMemberships.tenantId })
      .from(schema.tenantMemberships)
      .where(eq(schema.tenantMemberships.userId, user.id));
    for (const m of memberships)
      await writeAuditLog(tx, {
        tenantId: m.tenantId,
        actorUserId: null,
        source: "script",
        action: "two_factor.reset",
        resourceType: "user",
        resourceId: user.id,
        newValues: { note },
      });
  });
  return true;
}
