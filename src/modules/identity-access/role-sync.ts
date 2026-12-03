import { and, eq, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import { PERMISSIONS, PERMISSION_KEYS } from "./permissions";
import { OWNER_ROLE_KEY, ROLE_TEMPLATES } from "./role-templates";

/**
 * Keeps the database in step with the code (ADR-0005). Safe to run any number of times, in any
 * environment. It only ADDS: it never removes a permission, never changes a role an institute has
 * customised, and never touches memberships. Run by `npm run db:migrate`, `db:seed` and the access scripts.
 *
 * - `syncPermissionCatalogue`: copies the code-defined keys into `permissions`.
 * - `ensureRoleTemplates`: creates the missing template roles for ONE tenant. For an existing OWNER role it
 *   also adds any permission the owner does not yet have, so a new permission added by a later phase
 *   reaches the owner explicitly (the owner role lists every key; it is not a wildcard).
 */
export async function syncPermissionCatalogue(db: Database): Promise<void> {
  const rows = PERMISSION_KEYS.map((key) => ({
    key,
    module: PERMISSIONS[key].module,
    description: PERMISSIONS[key].description,
  }));
  await db
    .insert(schema.permissions)
    .values(rows)
    .onConflictDoUpdate({
      target: schema.permissions.key,
      set: {
        module: sql`excluded.module`,
        description: sql`excluded.description`,
      },
      setWhere: sql`(${schema.permissions.module}, ${schema.permissions.description}) is distinct from (excluded.module, excluded.description)`,
    });
}

export type RoleTemplateSyncResult = {
  rolesCreated: string[];
  ownerPermissionsAdded: number;
};

export async function ensureRoleTemplates(
  db: Database,
  tenantId: string,
): Promise<RoleTemplateSyncResult> {
  await syncPermissionCatalogue(db);
  return db.transaction(async (tx) => {
    const idByKey = await permissionIds(tx);
    const result: RoleTemplateSyncResult = {
      rolesCreated: [],
      ownerPermissionsAdded: 0,
    };
    for (const template of ROLE_TEMPLATES) {
      const [created] = await tx
        .insert(schema.roles)
        .values({
          tenantId,
          key: template.key,
          name: template.name,
          description: template.description,
          templateKey: template.key,
        })
        .onConflictDoNothing({
          target: [schema.roles.tenantId, schema.roles.key],
        })
        .returning({ id: schema.roles.id });

      if (created) {
        await tx.insert(schema.rolePermissions).values(
          template.permissions.map((key) => ({
            tenantId,
            roleId: created.id,
            permissionId: idByKey.get(key)!,
          })),
        );
        result.rolesCreated.push(template.key);
        await writeAuditLog(tx, {
          tenantId,
          actorUserId: null,
          source: "script",
          action: "role.created_from_template",
          resourceType: "role",
          resourceId: created.id,
          newValues: {
            key: template.key,
            permissions: [...template.permissions],
          },
        });
        continue;
      }

      if (template.key === OWNER_ROLE_KEY) {
        const added = await addMissingOwnerPermissions(
          tx,
          tenantId,
          idByKey,
          template.permissions,
        );
        result.ownerPermissionsAdded += added;
      }
    }
    return result;
  });
}

async function permissionIds(tx: DbTransaction) {
  const rows = await tx
    .select({ id: schema.permissions.id, key: schema.permissions.key })
    .from(schema.permissions);
  return new Map(rows.map((r) => [r.key, r.id]));
}

async function addMissingOwnerPermissions(
  tx: DbTransaction,
  tenantId: string,
  idByKey: Map<string, string>,
  wanted: readonly string[],
): Promise<number> {
  const [owner] = await tx
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(
      and(
        eq(schema.roles.tenantId, tenantId),
        eq(schema.roles.key, OWNER_ROLE_KEY),
      ),
    );
  if (!owner) return 0;
  const have = await tx
    .select({ permissionId: schema.rolePermissions.permissionId })
    .from(schema.rolePermissions)
    .where(eq(schema.rolePermissions.roleId, owner.id));
  const haveIds = new Set(have.map((r) => r.permissionId));
  const missing = wanted.filter((key) => !haveIds.has(idByKey.get(key)!));
  if (missing.length === 0) return 0;
  await tx
    .insert(schema.rolePermissions)
    .values(
      missing.map((key) => ({
        tenantId,
        roleId: owner.id,
        permissionId: idByKey.get(key)!,
      })),
    )
    .onConflictDoNothing();
  await writeAuditLog(tx, {
    tenantId,
    actorUserId: null,
    source: "script",
    action: "role.permissions_added",
    resourceType: "role",
    resourceId: owner.id,
    newValues: { added: missing },
  });
  return missing.length;
}

/** Catalogue plus template roles for every active tenant. Called by `npm run db:migrate`. */
export async function syncAccessForAllTenants(db: Database): Promise<{
  tenants: number;
  rolesCreated: number;
}> {
  await syncPermissionCatalogue(db);
  const tenants = await db
    .select({ id: schema.tenants.id })
    .from(schema.tenants)
    .where(eq(schema.tenants.status, "active"));
  let rolesCreated = 0;
  for (const tenant of tenants) {
    const result = await ensureRoleTemplates(db, tenant.id);
    rolesCreated += result.rolesCreated.length;
  }
  return { tenants: tenants.length, rolesCreated };
}
