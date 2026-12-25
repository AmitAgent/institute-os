import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";
import { and, eq, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import type { ServerEnv } from "../env";
import { createDb, type Database, type DbHandle } from "./index";
import * as schema from "./schema";

/**
 * One database per institute (Phase 55, ADR-0086), used when DATABASE_MODE is per_institute.
 *
 * The control database (DATABASE_URL) holds `institute_databases`: slug, domain, database name, status. A request's
 * host (ADR-0003) picks the row; the row picks the database; the institute's own role connects to it. That role can
 * connect to no other database. Services keep calling `getDb()`: it returns a database whose connections come from
 * the institute's pool, chosen when a query runs. No institute (unknown host, suspended, outside a request without
 * `withInstituteDatabase`): no connection at all.
 */
export type InstituteConfig = {
  /** Control database, as the app. Institute URLs reuse its host, port and options. */
  controlUrl: string;
  /** Key the institute roles' passwords are derived from. */
  passwordKey: string;
  poolLimit: number;
};

export type InstituteRow = typeof schema.instituteDatabases.$inferSelect;

export class NoInstituteDatabaseError extends Error {
  constructor() {
    super("No institute database for this request.");
    this.name = "NoInstituteDatabaseError";
  }
}

/** `sunrise-school` → `io_sunrise_school`. */
export function instituteDatabaseName(slug: string): string {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 55)
    throw new Error(
      "The slug must be lowercase letters, digits and dashes, at most 55 characters.",
    );
  return `io_${slug.replaceAll("-", "_")}`;
}

export const instituteRoleName = (databaseName: string) =>
  `${databaseName}_app`;

export const institutePassword = (key: string, role: string) =>
  createHmac("sha256", key)
    .update(`institute-role:${role}`)
    .digest("base64url");

/** The same server and options as `baseUrl`, another database and (optionally) another login. */
export function urlForDatabase(
  baseUrl: string,
  database: string,
  login?: { user: string; password: string },
): string {
  const url = new URL(baseUrl);
  url.pathname = `/${database}`;
  if (login) {
    url.username = encodeURIComponent(login.user);
    url.password = encodeURIComponent(login.password);
  }
  return url.toString();
}

export const instituteAppUrl = (
  config: InstituteConfig,
  databaseName: string,
) => {
  const role = instituteRoleName(databaseName);
  return urlForDatabase(config.controlUrl, databaseName, {
    user: role,
    password: institutePassword(config.passwordKey, role),
  });
};

export const instituteConfigFromEnv = (env: ServerEnv): InstituteConfig => ({
  controlUrl: env.DATABASE_URL,
  passwordKey: env.INSTITUTE_DB_PASSWORD_KEY ?? "",
  poolLimit: env.INSTITUTE_POOL_LIMIT,
});

/* -------------------------------------------------------------------------------------------------------------- */

/** On globalThis for the same reason as the scope in ./index: the shared pool may belong to another copy of this module. */
const databaseStorage = ((
  globalThis as unknown as { __instituteDatabase?: AsyncLocalStorage<string> }
).__instituteDatabase ??= new AsyncLocalStorage<string>());

/** Runs `fn` against one institute's database (cron loops, scripts). */
export const withInstituteDatabase = <T>(
  databaseName: string,
  fn: () => Promise<T>,
) => databaseStorage.run(databaseName, fn);

export const currentInstituteDatabase = () =>
  databaseStorage.getStore() ?? null;

type DatabaseResolver = () => Promise<string | null>;
const holder = globalThis as unknown as {
  __instituteDatabaseResolver?: DatabaseResolver;
  __institutePools?: Map<string, { handle: DbHandle; used: number }>;
};

/** Registered by the tenancy module: the database of the current request's host, or null. */
export function setInstituteDatabaseResolver(
  resolver: DatabaseResolver | undefined,
) {
  holder.__instituteDatabaseResolver = resolver;
}

/** The active registry row for a host lookup (slug or domain), or null. */
export async function findInstituteDatabase(
  control: Database,
  lookup: { by: "slug"; slug: string } | { by: "domain"; domain: string },
): Promise<InstituteRow | null> {
  const t = schema.instituteDatabases;
  const [row] = await control
    .select()
    .from(t)
    .where(
      and(
        eq(t.status, "active"),
        lookup.by === "slug"
          ? eq(t.slug, lookup.slug)
          : eq(t.primaryDomain, lookup.domain),
      ),
    );
  return row ?? null;
}

export async function listInstituteDatabases(
  control: Database,
  statuses: InstituteRow["status"][] = ["active"],
): Promise<InstituteRow[]> {
  const t = schema.instituteDatabases;
  const rows = await control
    .select()
    .from(t)
    .where(or(...statuses.map((s) => eq(t.status, s))))
    .orderBy(t.slug);
  return rows;
}

/** The institute's pool: bounded, closed when idle, and the least recently used closed past the limit. */
export function institutePool(
  config: InstituteConfig,
  databaseName: string,
): DbHandle {
  const pools = (holder.__institutePools ??= new Map());
  const hit = pools.get(databaseName);
  if (hit) {
    hit.used = Date.now();
    return hit.handle;
  }
  while (pools.size >= config.poolLimit) {
    const [oldest] = [...pools.entries()].sort((a, b) => a[1].used - b[1].used);
    if (!oldest) break;
    pools.delete(oldest[0]);
    void oldest[1].handle.pool.end().catch(() => {});
  }
  const handle = createDb(instituteAppUrl(config, databaseName), {
    max: 3,
    scope: "request",
    idleTimeoutMillis: 30_000,
  });
  pools.set(databaseName, { handle, used: Date.now() });
  return handle;
}

/** Tests: close every institute pool. */
export async function closeInstitutePools() {
  const pools = holder.__institutePools;
  if (!pools) return;
  const all = [...pools.values()];
  pools.clear();
  await Promise.all(all.map((p) => p.handle.pool.end().catch(() => {})));
}

/**
 * A `Database` whose every connection comes from the current institute's pool. The institute is the one named by
 * `withInstituteDatabase`, else the one the request's host resolves to; with neither it throws and opens nothing.
 */
export function routingHandle(config: InstituteConfig): DbHandle {
  const pick = async (): Promise<Pool> => {
    const name =
      databaseStorage.getStore() ??
      (await holder.__instituteDatabaseResolver?.()) ??
      null;
    if (!name) throw new NoInstituteDatabaseError();
    return institutePool(config, name).pool;
  };
  // Drizzle checks `instanceof Pool` to open transactions with `connect()`; only query and connect are used.
  const routing = Object.create(Pool.prototype) as Pool;
  Object.assign(routing, {
    query: async (...args: unknown[]) =>
      ((await pick()).query as (...a: unknown[]) => Promise<unknown>)(...args),
    connect: (
      callback?: (
        err: Error | undefined,
        client?: PoolClient,
        done?: () => void,
      ) => void,
    ) => {
      if (!callback) return pick().then((pool) => pool.connect());
      pick().then(
        (pool) => pool.connect(callback as never),
        (error: Error) => callback(error),
      );
      return undefined;
    },
    end: async () => closeInstitutePools(),
    on: () => routing,
  });
  return { db: drizzle(routing, { schema }), pool: routing };
}

/**
 * Runs `fn` once per active institute database (cron, workers, webhooks that are not tied to one host). In single
 * mode it runs once. Each run is independent: one failure does not stop the others; results say which failed.
 */
export async function forEachInstitute<T>(
  control: Database | null,
  fn: (institute: { slug: string; databaseName: string } | null) => Promise<T>,
): Promise<{ slug: string | null; ok: boolean; value?: T; error?: string }[]> {
  if (!control) return [{ slug: null, ok: true, value: await fn(null) }];
  const results: {
    slug: string | null;
    ok: boolean;
    value?: T;
    error?: string;
  }[] = [];
  for (const row of await listInstituteDatabases(control)) {
    try {
      const value = await withInstituteDatabase(row.databaseName, () =>
        fn({ slug: row.slug, databaseName: row.databaseName }),
      );
      results.push({ slug: row.slug, ok: true, value });
    } catch (error) {
      results.push({
        slug: row.slug,
        ok: false,
        error: (error as Error)?.name ?? "Error",
      });
    }
  }
  return results;
}
