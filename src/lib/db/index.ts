import { AsyncLocalStorage } from "node:async_hooks";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { getEnv } from "../env";
import { instituteConfigFromEnv, routingHandle } from "./institutes";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

export type DbHandle = { db: Database; pool: Pool };

/**
 * Row-level security scope (Phase 56, ADR-0085). Every table with a `tenant_id` has a policy that shows and accepts
 * only rows of `app.tenant_id`, unless `app.all_tenants` is on. The table owner and superusers are not bound by it;
 * the app's role (`app_rw`) is. Each connection is given its scope when it is taken from the pool:
 *
 * - inside `withTenantScope(id, fn)` or `withAllTenants(fn)`: that scope;
 * - otherwise, for the app's pool (`getDb()`): the institute of the request's host, or NOTHING outside a request;
 * - otherwise, for a pool made with `createDb` (scripts, tests): all institutes.
 */
export type TenantScope =
  { kind: "tenant"; tenantId: string } | { kind: "all" };

/**
 * On globalThis, like the pool that reads it: the development server can load this module again, and a scope set in one
 * copy must be seen by a pool made in another. Otherwise finding the institute waits for itself and the page hangs.
 */
const scopeStorage = ((
  globalThis as unknown as { __tenantScope?: AsyncLocalStorage<TenantScope> }
).__tenantScope ??= new AsyncLocalStorage<TenantScope>());

/** Runs `fn` with the database limited to one institute. */
export const withTenantScope = <T>(tenantId: string, fn: () => Promise<T>) =>
  scopeStorage.run({ kind: "tenant", tenantId }, fn);

/** Runs `fn` across every institute: cron, webhooks, workers and provider scripts only. */
export const withAllTenants = <T>(fn: () => Promise<T>) =>
  scopeStorage.run({ kind: "all" }, fn);

/** A route handler that works across institutes (cron, webhooks, workers). */
export const acrossAllTenants =
  <A extends unknown[], R>(handler: (...args: A) => Promise<R>) =>
  (...args: A) =>
    withAllTenants(() => handler(...args));

export const currentTenantScope = () => scopeStorage.getStore() ?? null;

type ScopeResolver = () => Promise<TenantScope | null>;
const requestHolder = globalThis as unknown as {
  __requestScopeResolver?: ScopeResolver;
};

/** Registered by the tenancy module: the scope of the current request (from its host), or null. */
export function setRequestScopeResolver(resolver: ScopeResolver | undefined) {
  requestHolder.__requestScopeResolver = resolver;
}

const SET_SCOPE =
  "select set_config('app.tenant_id', $1, false), set_config('app.all_tenants', $2, false)";

/** Wraps `pool.connect` (which `pool.query` also uses) so each checkout carries its scope. */
function scopePool(pool: Pool, fallback: () => Promise<TenantScope | null>) {
  const applied = new WeakMap<PoolClient, string>();
  const connect = pool.connect.bind(pool) as () => Promise<PoolClient>;
  const scoped = async (): Promise<PoolClient> => {
    const scope = scopeStorage.getStore() ?? (await fallback());
    const client = await connect();
    const tenantId = scope?.kind === "tenant" ? scope.tenantId : "";
    const all = scope?.kind === "all" ? "on" : "off";
    const key = `${tenantId}|${all}`;
    if (applied.get(client) !== key) {
      try {
        await client.query(SET_SCOPE, [tenantId, all]);
      } catch (error) {
        client.release(error as Error);
        throw error;
      }
      applied.set(client, key);
    }
    return client;
  };
  pool.connect = ((
    callback?: (
      err: Error | undefined,
      client: PoolClient | undefined,
      done: (release?: unknown) => void,
    ) => void,
  ) => {
    if (!callback) return scoped();
    scoped().then(
      (client) =>
        callback(undefined, client, (release) =>
          client.release(release as Error | boolean | undefined),
        ),
      (error: Error) => callback(error, undefined, () => {}),
    );
  }) as Pool["connect"];
}

/**
 * Create a client. Callers that create their own handle must call `pool.end()`. `scope: "all"` (default, for scripts
 * and tests) sees every institute unless `withTenantScope` says otherwise; `"request"` is the app's: the request's
 * institute, nothing outside a request.
 */
export function createDb(
  connectionString: string,
  options: {
    max?: number;
    scope?: "all" | "request";
    idleTimeoutMillis?: number;
  } = {},
): DbHandle {
  const pool = new Pool({
    connectionString,
    max: options.max ?? 5,
    ...(options.idleTimeoutMillis !== undefined
      ? { idleTimeoutMillis: options.idleTimeoutMillis }
      : {}),
  });
  // An idle connection the server closes (restart, failover, a dropped test database) is reported here instead of
  // crashing the process; the pool replaces it on the next checkout. Only the error code is logged.
  pool.on("error", (error: Error & { code?: string }) => {
    console.error("database_pool_error", error.code ?? error.name);
  });
  scopePool(
    pool,
    options.scope === "request"
      ? async () => (await requestHolder.__requestScopeResolver?.()) ?? null
      : async () => ({ kind: "all" }),
  );
  return { db: drizzle(pool, { schema }), pool };
}

const globalForDb = globalThis as unknown as { __instituteOsDb?: DbHandle };

/**
 * Shared client for the running app. Lazy, and cached on globalThis so Next.js
 * hot reload in development does not open a new pool on every change.
 * Keep the pool small: managed free-tier databases have low connection limits.
 */
export function getDb(): Database {
  if (!globalForDb.__instituteOsDb) {
    const env = getEnv();
    globalForDb.__instituteOsDb =
      env.DATABASE_MODE === "per_institute"
        ? routingHandle(instituteConfigFromEnv(env))
        : createDb(env.DATABASE_URL, { scope: "request" });
  }
  return globalForDb.__instituteOsDb.db;
}

const globalForControl = globalThis as unknown as {
  __instituteOsControl?: DbHandle;
};

/** The control database (per_institute mode): the registry of institute databases. */
export function getControlDb(): Database {
  globalForControl.__instituteOsControl ??= createDb(getEnv().DATABASE_URL, {
    max: 2,
  });
  return globalForControl.__instituteOsControl.db;
}

export { schema };
