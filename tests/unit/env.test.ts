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

  it("accepts DEFAULT_TENANT_SLUG for local development", () => {
    expect(
      parseEnv({
        DATABASE_URL: url,
        DEFAULT_TENANT_SLUG: "amit-coaching-hansi",
      }).DEFAULT_TENANT_SLUG,
    ).toBe("amit-coaching-hansi");
  });

  it("refuses DEFAULT_TENANT_SLUG in staging and production", () => {
    for (const APP_ENV of ["staging", "production"]) {
      expect(() =>
        parseEnv({ DATABASE_URL: url, APP_ENV, DEFAULT_TENANT_SLUG: "x-y" }),
      ).toThrow(/DEFAULT_TENANT_SLUG/);
    }
  });

  it("rejects a malformed DEFAULT_TENANT_SLUG", () => {
    expect(() =>
      parseEnv({ DATABASE_URL: url, DEFAULT_TENANT_SLUG: "Not A Slug" }),
    ).toThrow(EnvValidationError);
  });
  describe("authentication settings", () => {
    const secret = "x".repeat(32);

    it("keeps AUTH_SECRET optional for local work and builds", () => {
      expect(parseEnv({ DATABASE_URL: url }).AUTH_SECRET).toBeUndefined();
    });

    it("rejects a short AUTH_SECRET without echoing it", () => {
      try {
        parseEnv({ DATABASE_URL: url, AUTH_SECRET: "short-secret" });
        expect.unreachable();
      } catch (error) {
        expect((error as Error).message).toContain("AUTH_SECRET");
        expect((error as Error).message).not.toContain("short-secret");
      }
    });

    const s3 = {
      STORAGE_DRIVER: "s3",
      S3_ENDPOINT: "https://storage.example.in",
      S3_BUCKET: "institute-files",
      S3_ACCESS_KEY_ID: "test-access-key",
      S3_SECRET_ACCESS_KEY: "test-secret-key",
    };

    it.each(["staging", "production"])(
      "requires AUTH_SECRET and an https AUTH_BASE_URL in %s",
      (appEnv) => {
        expect(() => parseEnv({ DATABASE_URL: url, APP_ENV: appEnv })).toThrow(
          /AUTH_SECRET[\s\S]*AUTH_BASE_URL/,
        );
        expect(() =>
          parseEnv({
            DATABASE_URL: url,
            APP_ENV: appEnv,
            AUTH_SECRET: secret,
            AUTH_BASE_URL: "http://insecure.example.in",
          }),
        ).toThrow(/AUTH_BASE_URL/);
        expect(
          parseEnv({
            DATABASE_URL: url,
            APP_ENV: appEnv,
            AUTH_SECRET: secret,
            AUTH_BASE_URL: "https://institute.example.in",
            ...s3,
          }).AUTH_BASE_URL,
        ).toBe("https://institute.example.in");
      },
    );

    it.each(["staging", "production"])(
      "refuses the in-memory storage mock in %s",
      (appEnv) => {
        expect(() =>
          parseEnv({
            DATABASE_URL: url,
            APP_ENV: appEnv,
            AUTH_SECRET: secret,
            AUTH_BASE_URL: "https://institute.example.in",
          }),
        ).toThrow(/STORAGE_DRIVER/);
      },
    );

    it("needs every S3 setting when the driver is s3, and never prints them", () => {
      try {
        parseEnv({
          DATABASE_URL: url,
          STORAGE_DRIVER: "s3",
          S3_SECRET_ACCESS_KEY: "very-secret-key-value",
        });
        expect.unreachable();
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toMatch(
          /S3_ENDPOINT[\s\S]*S3_BUCKET[\s\S]*S3_ACCESS_KEY_ID/,
        );
        expect(message).not.toContain("very-secret-key-value");
      }
      expect(parseEnv({ DATABASE_URL: url }).STORAGE_DRIVER).toBe("mock");
    });
  });
});
