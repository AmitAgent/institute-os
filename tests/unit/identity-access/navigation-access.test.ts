import { describe, expect, it } from "vitest";
import {
  otherPortals,
  visibleNav,
} from "@/modules/identity-access/navigation-access";
import type { PermissionKey } from "@/modules/identity-access/permissions";
import type { AccessContext } from "@/modules/identity-access/policy";

const context = (...permissions: PermissionKey[]): AccessContext => ({
  userId: "u1",
  tenantId: "t1",
  membershipId: "m1",
  permissions: new Set(permissions),
  branchScope: { kind: "all" },
});

describe("visibleNav", () => {
  it("shows an admin only the sections their permissions open", () => {
    const labels = visibleNav(
      "admin",
      context("portal.admin.access", "fees.read", "students.read"),
    ).map((i) => i.label);
    expect(labels).toEqual(["Dashboard", "Students", "Fees"]);
  });

  it("keeps the full list for parent and student portals", () => {
    expect(visibleNav("parent", context("portal.parent.access")).length).toBe(
      5,
    );
  });
});

describe("otherPortals", () => {
  it("lists only other portals the person may open", () => {
    const ctx = context("portal.admin.access", "portal.parent.access");
    expect(otherPortals("admin", ctx).map((p) => p.role)).toEqual(["parent"]);
    expect(otherPortals("parent", ctx).map((p) => p.role)).toEqual(["admin"]);
  });

  it("is empty for a person with a single portal", () => {
    expect(otherPortals("admin", context("portal.admin.access"))).toEqual([]);
  });
});
