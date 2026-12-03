import { describe, expect, it } from "vitest";
import type { PermissionKey } from "@/modules/identity-access/permissions";
import {
  AccessDeniedError,
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";

const context = (...permissions: PermissionKey[]): AccessContext => ({
  userId: "u1",
  tenantId: "t1",
  membershipId: "m1",
  permissions: new Set(permissions),
});

describe("can", () => {
  it("allows a held permission and denies everything else (deny by default)", () => {
    const ctx = context("fees.read");
    expect(can(ctx, "fees.read")).toBe(true);
    expect(can(ctx, "fees.manage")).toBe(false);
    expect(can(context(), "fees.read")).toBe(false);
  });

  it("denies a key the code does not know, even if it is in the set", () => {
    const ctx = {
      ...context(),
      permissions: new Set([
        "made.up",
      ]) as unknown as AccessContext["permissions"],
    };
    expect(can(ctx, "made.up" as PermissionKey)).toBe(false);
  });

  it("denies any scope narrower than the tenant until Phase 07 supports it", () => {
    const ctx = context("attendance.manage");
    expect(
      can(ctx, "attendance.manage", {
        type: "branch",
        branchId: "b1",
      } as never),
    ).toBe(false);
  });
});

describe("assertCan", () => {
  it("throws AccessDeniedError when the permission is missing", () => {
    expect(() => assertCan(context(), "fees.manage")).toThrow(
      AccessDeniedError,
    );
    expect(() =>
      assertCan(context("fees.manage"), "fees.manage"),
    ).not.toThrow();
  });
});
