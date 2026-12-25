import { and, eq, inArray, sql } from "drizzle-orm";
import {
  getControlDb,
  getDb,
  schema,
  withAllTenants,
  type Database,
} from "@/lib/db";
import {
  listInstituteDatabases,
  withInstituteDatabase,
} from "@/lib/db/institutes";
import { getEnv } from "@/lib/env";
import {
  cancelLatestRecharge,
  loadMaintenanceView,
  maintenanceStatusOn,
  recordRecharge,
  type MaintenanceStatus,
  type MaintenanceView,
  type RecordRechargeInput,
} from "@/modules/maintenance";
import { auditedAction, type ProviderActor } from "./audit";

/**
 * What the provider can see and do with institutes (Phase 80, ADR-0092). Works in both database modes. It reads only the
 * institute's own details, a count of students and its recharges: never a student, parent or staff record.
 */
export class InstituteNotFoundError extends Error {
  constructor() {
    super("Institute not found.");
    this.name = "InstituteNotFoundError";
  }
}

export type InstituteTenant = {
  id: string;
  slug: string;
  name: string;
  domain: string | null;
  status: string;
};

/** Runs `fn` on the database that holds this institute, active or suspended. */
export async function withInstitute<T>(
  slug: string,
  fn: (db: Database, tenant: InstituteTenant) => Promise<T>,
): Promise<T> {
  const run = async (db: Database) => {
    const t = schema.tenants;
    const [tenant] = await db
      .select({
        id: t.id,
        slug: t.slug,
        name: t.name,
        domain: t.primaryDomain,
        status: t.status,
      })
      .from(t)
      .where(eq(t.slug, slug));
    if (!tenant) throw new InstituteNotFoundError();
    return fn(db, tenant);
  };
  if (getEnv().DATABASE_MODE !== "per_institute") return run(getControlDb());
  const r = schema.instituteDatabases;
  const [row] = await getControlDb()
    .select({ databaseName: r.databaseName })
    .from(r)
    .where(and(eq(r.slug, slug), inArray(r.status, ["active", "suspended"])));
  if (!row) throw new InstituteNotFoundError();
  return withInstituteDatabase(row.databaseName, () =>
    withAllTenants(() => run(getDb())),
  );
}

export type InstituteSummary =
  | {
      reachable: true;
      slug: string;
      name: string;
      domain: string | null;
      status: "active" | "suspended" | "archived";
      students: number;
      maintenance: MaintenanceStatus;
    }
  | { reachable: false; slug: string; domain: string | null };

async function summaries(
  db: Database,
  now: Date,
  slug?: string,
): Promise<Extract<InstituteSummary, { reachable: true }>[]> {
  const rows = await db.execute<{
    slug: string;
    name: string;
    domain: string | null;
    status: string;
    archived: boolean;
    timezone: string | null;
    students: number;
    valid_until: string | null;
  }>(sql`
    select t.slug, t.name, t.primary_domain as domain, t.status, t.archived_at is not null as archived, ts.timezone,
      (select count(distinct e.student_id)::int from student_enrollments e
        where e.tenant_id = t.id and e.status = 'active') as students,
      (select max(r.ends_on)::text from maintenance_recharges r
        where r.tenant_id = t.id and r.status = 'active') as valid_until
    from tenants t left join tenant_settings ts on ts.tenant_id = t.id
    ${slug === undefined ? sql`` : sql`where t.slug = ${slug}`}
    order by t.name, t.slug`);
  return rows.rows.map((r) => ({
    reachable: true,
    slug: r.slug,
    name: r.name,
    domain: r.domain,
    status: r.archived
      ? "archived"
      : r.status === "active"
        ? "active"
        : "suspended",
    students: r.students,
    maintenance: maintenanceStatusOn(
      r.valid_until,
      new Intl.DateTimeFormat("en-CA", {
        timeZone: r.timezone ?? "Asia/Kolkata",
      }).format(now),
    ),
  }));
}

/** Every institute except erased ones. One whose database does not answer is still listed. */
export async function listInstitutes(
  now = new Date(),
): Promise<InstituteSummary[]> {
  const control = getControlDb();
  if (getEnv().DATABASE_MODE !== "per_institute")
    return summaries(control, now);
  const rows = await listInstituteDatabases(control, ["active", "suspended"]);
  const list: InstituteSummary[] = [];
  // A few at a time: each institute has its own small pool.
  for (let i = 0; i < rows.length; i += 5)
    list.push(
      ...(await Promise.all(
        rows.slice(i, i + 5).map(async (row): Promise<InstituteSummary> => {
          const missing = {
            reachable: false as const,
            slug: row.slug,
            domain: row.primaryDomain,
          };
          try {
            const [found] = await withInstituteDatabase(row.databaseName, () =>
              withAllTenants(() => summaries(getDb(), now, row.slug)),
            );
            return found ?? missing;
          } catch {
            return missing;
          }
        }),
      )),
    );
  return list;
}

export const getInstituteRecharges = (
  slug: string,
): Promise<{ tenant: InstituteTenant; view: MaintenanceView }> =>
  withInstitute(slug, async (db, tenant) => ({
    tenant,
    view: await loadMaintenanceView(db, tenant.id),
  }));

export const recordInstituteRecharge = (
  actor: ProviderActor,
  slug: string,
  input: Pick<
    RecordRechargeInput,
    "months" | "kind" | "paidOn" | "reference" | "note"
  > & { expectedValidUntil: string | null },
) =>
  auditedAction(
    getControlDb(),
    actor,
    {
      action: "recharge.record",
      instituteSlug: slug,
      details: { ...input },
    },
    () =>
      withInstitute(slug, (db, tenant) =>
        recordRecharge(db, { ...input, tenantId: tenant.id, source: "app" }),
      ),
    ({ recharge }) => ({
      rechargeId: recharge.id,
      amountPaise: recharge.amountPaise,
      startsOn: recharge.startsOn,
      endsOn: recharge.endsOn,
    }),
  );

export const cancelInstituteRecharge = (
  actor: ProviderActor,
  slug: string,
  input: { rechargeId: string; note: string },
) =>
  auditedAction(
    getControlDb(),
    actor,
    { action: "recharge.cancel", instituteSlug: slug, details: { ...input } },
    () =>
      withInstitute(slug, (db, tenant) =>
        cancelLatestRecharge(db, {
          tenantId: tenant.id,
          note: input.note,
          expectedId: input.rechargeId,
          source: "app",
        }),
      ),
    ({ recharge }) => ({
      rechargeId: recharge.id,
      startsOn: recharge.startsOn,
      endsOn: recharge.endsOn,
    }),
  );
