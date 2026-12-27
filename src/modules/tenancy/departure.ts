import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { StorageAdapter } from "@/integrations/storage/types";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";

/**
 * When an institute leaves (Phase 56, ADR-0084, `docs/operations/data-ownership.md`):
 *
 *   1. `institute:leave`  records the request and the first day erasure is allowed (after the grace period), and
 *                         suspends the institute so nobody signs in to it any more.
 *   2. `institute:export` writes every row of the institute (one NDJSON file per table), the people who belong to
 *                         it (name and email only) and its stored files, with a manifest of counts and SHA-256.
 *   3. `institute:erase`  after the grace period and only once an export exists: deletes every row with its
 *                         tenant_id, its stored files, and the logins that belong to no other institute; writes a
 *                         ledger row with counts only.
 *
 * Erasure runs as a database administrator (it switches triggers off for its own session), never as the app.
 */
export class DepartureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DepartureError";
  }
}

/** Every table in `public` with a `tenant_id` column, except `tenants` itself. */
export async function tenantTables(db: Database): Promise<string[]> {
  const rows = await db.execute<{ table_name: string }>(sql`
    select c.table_name from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'tenant_id' and t.table_type = 'BASE TABLE'
    order by c.table_name`);
  return rows.rows.map((r) => r.table_name);
}

/** Storage keys recorded for the institute (every stored object is recorded in one of these tables). */
async function storedKeys(db: Database, tenantId: string): Promise<string[]> {
  const rows = await db.execute<{ key: string }>(sql`
    select storage_key as key from stored_files where tenant_id = ${tenantId}
    union select storage_key from carryon_thumbnails where tenant_id = ${tenantId}
    union select storage_key from carryon_recordings where tenant_id = ${tenantId}
    union select output_key from carryon_render_jobs where tenant_id = ${tenantId} and attempts > 0
    union select storage_key from promo_photos where tenant_id = ${tenantId} and removed_at is null
    union select output_key from carryon_promo_versions
      where tenant_id = ${tenantId} and render_attempts > 0 and output_deleted_at is null`);
  return rows.rows.map((r) => r.key);
}

async function tenantBySlug(db: Database, slug: string) {
  const [tenant] = await db
    .select({
      id: schema.tenants.id,
      slug: schema.tenants.slug,
      name: schema.tenants.name,
    })
    .from(schema.tenants)
    .where(eq(schema.tenants.slug, slug));
  if (!tenant) throw new DepartureError(`No institute with slug "${slug}".`);
  return tenant;
}

const audit = (
  db: DbExecutor,
  tenantId: string,
  action: string,
  values: Record<string, unknown>,
) =>
  writeAuditLog(db, {
    tenantId,
    actorUserId: null,
    source: "script",
    action,
    resourceType: "tenant",
    resourceId: tenantId,
    newValues: values,
  });

const addDays = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export async function registerDeparture(
  db: Database,
  slug: string,
  input: { requestedOn: string; graceDays: number; note: string },
): Promise<{ eraseAfter: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.requestedOn))
    throw new DepartureError("requested-on must be a date like 2027-03-31.");
  if (!Number.isInteger(input.graceDays) || input.graceDays < 30)
    throw new DepartureError(
      "The grace period is at least 30 days (data-ownership.md).",
    );
  if (!input.note.trim())
    throw new DepartureError("Give a note (who asked, how).");
  const tenant = await tenantBySlug(db, slug);
  const eraseAfter = addDays(input.requestedOn, input.graceDays);
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.instituteDepartures)
      .values({
        tenantId: tenant.id,
        requestedOn: input.requestedOn,
        eraseAfter,
        note: input.note.trim(),
      })
      .onConflictDoUpdate({
        target: schema.instituteDepartures.tenantId,
        set: {
          requestedOn: input.requestedOn,
          eraseAfter,
          note: input.note.trim(),
        },
      });
    await tx
      .update(schema.tenants)
      .set({ status: "suspended" })
      .where(eq(schema.tenants.id, tenant.id));
    await audit(tx, tenant.id, "institute.departure_registered", {
      requestedOn: input.requestedOn,
      eraseAfter,
    });
  });
  return { eraseAfter };
}

export type ExportManifest = {
  institute: { id: string; slug: string; name: string };
  exportedAt: string;
  tables: Record<string, { rows: number; sha256: string }>;
  files: { count: number; missing: number };
};

/**
 * Writes the institute's data under `outDir/<slug>-<date>/`. Without a storage adapter the file contents are
 * skipped (their keys are still listed). Records the export on an open departure. Returns the manifest.
 */
export async function exportInstitute(
  db: Database,
  storage: StorageAdapter | null,
  slug: string,
  outDir: string,
  now: Date = new Date(),
): Promise<{ dir: string; manifest: ExportManifest; manifestSha256: string }> {
  const tenant = await tenantBySlug(db, slug);
  const dir = join(outDir, `${tenant.slug}-${now.toISOString().slice(0, 10)}`);
  mkdirSync(join(dir, "tables"), { recursive: true, mode: 0o700 });
  const manifest: ExportManifest = {
    institute: tenant,
    exportedAt: now.toISOString(),
    tables: {},
    files: { count: 0, missing: 0 },
  };
  const writeTable = (name: string, rows: unknown[]) => {
    const body =
      rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");
    writeFileSync(join(dir, "tables", `${name}.ndjson`), body, { mode: 0o600 });
    manifest.tables[name] = {
      rows: rows.length,
      sha256: createHash("sha256").update(body).digest("hex"),
    };
  };
  writeTable(
    "tenants",
    (await db.execute(sql`select * from tenants where id = ${tenant.id}`)).rows,
  );
  for (const table of await tenantTables(db)) {
    // Keys to the institute's paid accounts: it has its own copy, and the sealed ones open only here (ADR-0091).
    if (table === "institute_service_accounts") continue;
    const rows = await db.execute(
      sql`select * from ${sql.identifier(table)} where tenant_id = ${tenant.id} order by 1`,
    );
    writeTable(table, rows.rows);
  }
  // The people of the institute: who they are, not their passwords or sessions.
  writeTable(
    "users",
    (
      await db.execute(sql`
        select u.id, u.name, u.email, u.created_at from users u
        where exists (select 1 from tenant_memberships m where m.user_id = u.id and m.tenant_id = ${tenant.id})
        order by u.created_at`)
    ).rows,
  );
  for (const key of await storedKeys(db, tenant.id)) {
    manifest.files.count++;
    const bytes = storage ? await storage.get(key) : null;
    if (!bytes) {
      manifest.files.missing++;
      continue;
    }
    const path = join(dir, "files", key.replace(/^tenants\/[^/]+\//, ""));
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, bytes, { mode: 0o600 });
  }
  const manifestBody = JSON.stringify(manifest, null, 2);
  writeFileSync(join(dir, "manifest.json"), manifestBody, { mode: 0o600 });
  const manifestSha256 = createHash("sha256")
    .update(manifestBody)
    .digest("hex");
  await db.transaction(async (tx) => {
    await tx
      .update(schema.instituteDepartures)
      .set({ exportedAt: now, exportManifestSha256: manifestSha256 })
      .where(eq(schema.instituteDepartures.tenantId, tenant.id));
    await audit(tx, tenant.id, "institute.exported", {
      tables: Object.keys(manifest.tables).length,
      files: manifest.files.count,
      manifestSha256,
    });
  });
  return { dir, manifest, manifestSha256 };
}

export type ErasureResult = {
  tables: number;
  rows: number;
  files: number;
  usersRemoved: number;
};

/**
 * Erases the institute. `adminDb` must be a superuser connection (it sets `session_replication_role = replica` so
 * the keep-forever triggers do not stop the deletion). Refuses unless the departure is recorded, an export was made
 * and the grace period is over.
 */
export async function eraseInstitute(
  adminDb: Database,
  storage: StorageAdapter | null,
  slug: string,
  input: { today: string; note: string },
): Promise<ErasureResult> {
  const tenant = await tenantBySlug(adminDb, slug);
  const [departure] = await adminDb
    .select()
    .from(schema.instituteDepartures)
    .where(eq(schema.instituteDepartures.tenantId, tenant.id));
  if (!departure)
    throw new DepartureError(
      "No departure is recorded: run institute:leave first.",
    );
  if (!departure.exportedAt)
    throw new DepartureError("No export was made: run institute:export first.");
  if (input.today < departure.eraseAfter)
    throw new DepartureError(
      `The grace period runs until ${departure.eraseAfter}; erasure is allowed from that day.`,
    );
  const keys = await storedKeys(adminDb, tenant.id);
  const tables = await tenantTables(adminDb);
  const members = (
    await adminDb.execute<{ user_id: string }>(
      sql`select distinct user_id from tenant_memberships where tenant_id = ${tenant.id}`,
    )
  ).rows.map((r) => r.user_id);

  let rows = 0;
  await adminDb.transaction(async (tx) => {
    // Triggers (keep-forever guards and foreign keys) are off for this transaction only.
    await tx.execute(sql`set local session_replication_role = replica`);
    for (const table of tables) {
      const result = await tx.execute(
        sql`delete from ${sql.identifier(table)} where tenant_id = ${tenant.id}`,
      );
      rows += result.rowCount ?? 0;
    }
    await tx.execute(sql`delete from tenants where id = ${tenant.id}`);
    await tx.execute(sql`set local session_replication_role = origin`);
  });

  // Logins that now belong to no institute go too (sessions, accounts and two-factor follow by cascade). A login
  // still referenced elsewhere is kept: the foreign key refuses and that one is skipped.
  let usersRemoved = 0;
  for (const userId of members) {
    try {
      const result = await adminDb.execute(sql`
        delete from users u where u.id = ${userId}
          and not exists (select 1 from tenant_memberships m where m.user_id = u.id)`);
      usersRemoved += result.rowCount ?? 0;
    } catch {
      // Referenced by another institute's records: keep the login.
    }
  }

  let files = 0;
  if (storage)
    for (const key of keys) {
      await storage.delete(key);
      files++;
    }

  const result = { tables: tables.length, rows, files, usersRemoved };
  await adminDb.insert(schema.erasedInstitutes).values({
    slug: tenant.slug,
    formerTenantId: tenant.id,
    erasedAt: new Date(),
    ...result,
    note: input.note.trim() || "erased after the grace period",
  });
  return result;
}
