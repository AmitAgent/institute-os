import { describe, expect, it } from "vitest";
import { bearerMatches } from "@/jobs/auth";
import { BACKOFF_MINUTES, backoffMinutes } from "@/jobs/runner";

describe("job backoff (25A.1, ADR-0032)", () => {
  it("waits 1, 5, 30, 120, then 720 minutes", () => {
    expect([1, 2, 3, 4, 5, 6, 9].map(backoffMinutes)).toEqual([
      1, 5, 30, 120, 720, 720, 720,
    ]);
    expect(backoffMinutes(0)).toBe(1);
    expect(BACKOFF_MINUTES).toHaveLength(5);
  });
});

describe("cron bearer check", () => {
  const secret = "s".repeat(40);
  it("accepts only the exact secret as a bearer token", () => {
    expect(bearerMatches(`Bearer ${secret}`, secret)).toBe(true);
    expect(bearerMatches(`Bearer ${secret}x`, secret)).toBe(false);
    expect(bearerMatches(secret, secret)).toBe(false);
    expect(bearerMatches(`bearer ${secret}`, secret)).toBe(false);
    expect(bearerMatches(null, secret)).toBe(false);
    expect(bearerMatches("Bearer ", undefined)).toBe(false);
    expect(bearerMatches("Bearer ", "")).toBe(false);
  });
});
