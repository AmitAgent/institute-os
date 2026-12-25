import { and, eq, isNotNull, isNull } from "drizzle-orm";
import {
  getControlDb,
  getDb,
  schema,
  withAllTenants,
  type Database,
} from "@/lib/db";
import {
  findInstituteDatabase,
  listInstituteDatabases,
} from "@/lib/db/institutes";
import { getEnv } from "@/lib/env";
import { normalizeHost } from "./host";

/**
 * The addresses of every active institute (ADR-0099). With one database per institute the control database's registry
 * has them (`institute_databases.primary_domain`, written together with the institute's `tenants.primary_domain`);
 * with a shared database, `tenants` itself. The same answer for every request: it never depends on who asks.
 */
const { tenants } = schema;
const activeTenant = and(
  eq(tenants.status, "active"),
  isNull(tenants.archivedAt),
);
const perInstitute = () => getEnv().DATABASE_MODE === "per_institute";

const domainsOf = (rows: { primaryDomain: string | null }[]) =>
  rows.flatMap((r) => (r.primaryDomain ? [r.primaryDomain] : []));

/** From the `tenants` of one shared database. */
export const activeTenantDomains = async (db: Database) =>
  domainsOf(
    await db
      .select({ primaryDomain: tenants.primaryDomain })
      .from(tenants)
      .where(and(activeTenant, isNotNull(tenants.primaryDomain))),
  );

export async function activeInstituteDomains(): Promise<string[]> {
  return perInstitute()
    ? domainsOf(await listInstituteDatabases(getControlDb()))
    : withAllTenants(() => activeTenantDomains(getDb()));
}

/** Is this exactly an active institute's `primary_domain`? No `www.`, no subdomains, no provider address. */
export async function isActiveInstituteDomain(name: string): Promise<boolean> {
  const domain = name.toLowerCase();
  if (normalizeHost(domain) !== domain) return false;
  if (domain === getEnv().SUPER_ADMIN_HOST) return false;
  if (perInstitute())
    return (
      (await findInstituteDatabase(getControlDb(), {
        by: "domain",
        domain,
      })) !== null
    );
  const rows = await withAllTenants(() =>
    getDb()
      .select({ id: tenants.id })
      .from(tenants)
      .where(and(activeTenant, eq(tenants.primaryDomain, domain))),
  );
  return rows.length > 0;
}
