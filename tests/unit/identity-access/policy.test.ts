import { describe, expect, it } from "vitest";
import type { PermissionKey } from "@/modules/identity-access/permissions";
import {
  AccessDeniedError,
  assertCan,
  assertCanAcrossAllBranches,
  can,
  canAccessBranch,
  hasAllBranches,
  type AccessContext,
  type BranchScope,
} from "@/modules/identity-access/policy";

const context = (...permissions: PermissionKey[]): AccessContext => ({
  userId: "u1",
  tenantId: "t1",
  membershipId: "m1",
  permissions: new Set(permissions),
  branchScope: { kind: "all" },
});

const limitedTo = (
  branchIds: string[],
  ...permissions: PermissionKey[]
): AccessContext => ({
  ...context(...permissions),
  branchScope: { kind: "limited", branchIds: new Set(branchIds) },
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

  it("branch scope needs the permission AND access to that branch", () => {
    const all = context("attendance.manage");
    expect(
      can(all, "attendance.manage", { type: "branch", branchId: "b1" }),
    ).toBe(true);
    // Having branch access is not enough without the permission.
    expect(
      can(context(), "attendance.manage", { type: "branch", branchId: "b1" }),
    ).toBe(false);

    const limited = limitedTo(["b1"], "attendance.manage");
    expect(
      can(limited, "attendance.manage", { type: "branch", branchId: "b1" }),
    ).toBe(true);
    expect(
      can(limited, "attendance.manage", { type: "branch", branchId: "b2" }),
    ).toBe(false);
  });

  it("tenant scope is the permission itself, so a limited person can still open the page", () => {
    expect(can(limitedTo(["b1"], "fees.read"), "fees.read")).toBe(true);
    expect(can(limitedTo([], "fees.read"), "fees.read")).toBe(true);
  });

  it("denies a scope shape it does not know (fail closed)", () => {
    expect(
      can(context("fees.read"), "fees.read", {
        type: "program",
        programId: "p1",
      } as never),
    ).toBe(false);
  });
});

describe("branch scope", () => {
  it("all reaches every branch; limited reaches only the listed ones", () => {
    expect(canAccessBranch(context(), "anything")).toBe(true);
    expect(canAccessBranch(limitedTo(["b1"]), "b1")).toBe(true);
    expect(canAccessBranch(limitedTo(["b1"]), "b2")).toBe(false);
  });

  it("limited with no branches reaches nothing (fail closed)", () => {
    expect(canAccessBranch(limitedTo([]), "b1")).toBe(false);
  });

  it("an unknown scope kind reaches nothing", () => {
    const ctx = {
      ...context(),
      branchScope: { kind: "mystery" } as unknown as BranchScope,
    };
    expect(canAccessBranch(ctx, "b1")).toBe(false);
    expect(hasAllBranches(ctx)).toBe(false);
  });

  it("hasAllBranches is true only for the all scope", () => {
    expect(hasAllBranches(context())).toBe(true);
    expect(hasAllBranches(limitedTo(["b1"]))).toBe(false);
  });
});

describe("assertCanAcrossAllBranches", () => {
  it("needs the permission and an unlimited scope", () => {
    expect(() =>
      assertCanAcrossAllBranches(context("branches.manage"), "branches.manage"),
    ).not.toThrow();
    expect(() =>
      assertCanAcrossAllBranches(context(), "branches.manage"),
    ).toThrow(AccessDeniedError);
    expect(() =>
      assertCanAcrossAllBranches(
        limitedTo(["b1"], "branches.manage"),
        "branches.manage",
      ),
    ).toThrow(AccessDeniedError);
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
