import { describe, expect, it } from "vitest";
import { EnvValidationError, parseEnv } from "@/lib/env";

const url = "postgresql://user:s3cret-pass@localhost:5432/institute_os";

describe("parseEnv", () => {
  it("accepts a valid configuration and applies safe defaults", () => {
    const env = parseEnv({ DATABASE_URL: url });
    expect(env.APP_ENV).toBe("local");
    expect(env.NODE_ENV).toBe("development");
    expect(env.SEED_ALLOW_NON_LOCAL).toBe(false);
  });

  it("requires DATABASE_URL", () => {
    expect(() => parseEnv({})).toThrow(EnvValidationError);
  });

  it("rejects a non-postgres URL without leaking the value", () => {
    const bad = "mysql://user:s3cret-pass@localhost/db";
    try {
      parseEnv({ DATABASE_URL: bad });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect((error as Error).message).toContain("DATABASE_URL");
      expect((error as Error).message).not.toContain("s3cret-pass");
    }
  });

  it("rejects an unknown APP_ENV", () => {
    expect(() => parseEnv({ DATABASE_URL: url, APP_ENV: "prod" })).toThrow(
      EnvValidationError,
    );
  });

  it("parses SEED_ALLOW_NON_LOCAL as a boolean", () => {
    expect(
      parseEnv({ DATABASE_URL: url, SEED_ALLOW_NON_LOCAL: "true" })
        .SEED_ALLOW_NON_LOCAL,
    ).toBe(true);
  });
});
