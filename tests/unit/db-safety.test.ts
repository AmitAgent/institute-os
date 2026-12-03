import { describe, expect, it } from "vitest";
import {
  assertSafeDatabaseOperation,
  isLocalDatabaseUrl,
  UnsafeDatabaseOperationError,
} from "@/lib/db/safety";

const local = "postgresql://u:p@localhost:5432/institute_os";
const remote = "postgresql://u:p@db.example-host.test:5432/institute_os";

const base = {
  appEnv: "local",
  nodeEnv: "development",
  databaseUrl: local,
} as const;

describe("isLocalDatabaseUrl", () => {
  it.each([
    local,
    "postgresql://u:p@127.0.0.1:5432/x",
    "postgresql://u:p@[::1]:5432/x",
    "postgresql:///x?host=/var/run/postgresql",
  ])("treats %s as local", (url) => expect(isLocalDatabaseUrl(url)).toBe(true));

  it.each([remote, "not a url"])("treats %s as not local", (url) =>
    expect(isLocalDatabaseUrl(url)).toBe(false),
  );
});

describe("assertSafeDatabaseOperation", () => {
  it("allows seeding a local database in local/test/staging", () => {
    for (const appEnv of ["local", "test", "staging"]) {
      expect(() =>
        assertSafeDatabaseOperation({ ...base, operation: "seed", appEnv }),
      ).not.toThrow();
    }
  });

  it("refuses to seed or reset when APP_ENV is production", () => {
    for (const operation of ["seed", "reset"] as const) {
      expect(() =>
        assertSafeDatabaseOperation({
          ...base,
          operation,
          appEnv: "production",
        }),
      ).toThrow(UnsafeDatabaseOperationError);
    }
  });

  it("refuses when NODE_ENV is production, even if APP_ENV says local", () => {
    expect(() =>
      assertSafeDatabaseOperation({
        ...base,
        operation: "seed",
        nodeEnv: "production",
      }),
    ).toThrow(/production/);
  });

  it("refuses a production seed even with the non-local override", () => {
    expect(() =>
      assertSafeDatabaseOperation({
        operation: "seed",
        appEnv: "production",
        nodeEnv: "production",
        databaseUrl: remote,
        allowNonLocal: true,
      }),
    ).toThrow(UnsafeDatabaseOperationError);
  });

  it("refuses to seed a non-local database unless explicitly allowed", () => {
    const input = { ...base, operation: "seed", databaseUrl: remote } as const;
    expect(() => assertSafeDatabaseOperation(input)).toThrow(
      UnsafeDatabaseOperationError,
    );
    expect(() =>
      assertSafeDatabaseOperation({
        ...input,
        appEnv: "staging",
        allowNonLocal: true,
      }),
    ).not.toThrow();
  });

  it("never resets a non-local database, even with the override", () => {
    expect(() =>
      assertSafeDatabaseOperation({
        ...base,
        operation: "reset",
        databaseUrl: remote,
        allowNonLocal: true,
      }),
    ).toThrow(UnsafeDatabaseOperationError);
  });

  it("does not leak the database URL in error messages", () => {
    try {
      assertSafeDatabaseOperation({
        ...base,
        operation: "seed",
        databaseUrl: remote,
      });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain("db.example-host.test");
      expect((error as Error).message).not.toContain(":p@");
    }
  });
});
