/**
 * Guards for operations that write seed data or destroy data.
 * Pure functions so they can be unit tested without a database.
 */

export class UnsafeDatabaseOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeDatabaseOperationError";
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLocalDatabaseUrl(databaseUrl: string): boolean {
  let host: string;
  try {
    host = new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    return false; // unparseable: treat as not local
  }
  // An empty host means a unix socket connection on this machine.
  return host === "" || LOCAL_HOSTS.has(host);
}

export type SafetyInput = {
  operation: "seed" | "reset";
  appEnv: string;
  nodeEnv: string;
  databaseUrl: string;
  /** Seed only: explicit opt-in for a shared, non-local development database. */
  allowNonLocal?: boolean;
};

/**
 * Throws unless it is safe to run the operation.
 * - Production is always refused (by APP_ENV or NODE_ENV).
 * - Non-local databases are refused for reset, and for seed unless explicitly allowed.
 * Messages never include the database URL (it contains a password).
 */
export function assertSafeDatabaseOperation(input: SafetyInput): void {
  const {
    operation,
    appEnv,
    nodeEnv,
    databaseUrl,
    allowNonLocal = false,
  } = input;

  if (appEnv === "production" || nodeEnv === "production") {
    throw new UnsafeDatabaseOperationError(
      `Refusing to ${operation}: production environment detected (APP_ENV=${appEnv}, NODE_ENV=${nodeEnv}).`,
    );
  }

  if (!isLocalDatabaseUrl(databaseUrl)) {
    if (operation === "reset") {
      throw new UnsafeDatabaseOperationError(
        "Refusing to reset: DATABASE_URL does not point to this machine. Reset only runs against a local database.",
      );
    }
    if (!allowNonLocal) {
      throw new UnsafeDatabaseOperationError(
        "Refusing to seed: DATABASE_URL does not point to this machine. " +
          "For a shared development database set SEED_ALLOW_NON_LOCAL=true. Never use a database holding real data.",
      );
    }
  }
}
