import { expect, test } from "vitest";
import { portalHome } from "@/modules/identity-access/navigation-access";
import type { PermissionKey } from "@/modules/identity-access/permissions";
import type { AccessContext } from "@/modules/identity-access/policy";

const home = (...permissions: PermissionKey[]) =>
  portalHome({
    userId: "u",
    tenantId: "t",
    membershipId: "m",
    permissions: new Set(permissions),
    branchScope: { kind: "all" },
  } satisfies AccessContext);

test("each person goes to their own portal; staff who are also parents go to the office first", () => {
  expect(home("portal.admin.access")).toBe("/admin");
  expect(home("portal.parent.access")).toBe("/parent");
  expect(home("portal.student.access")).toBe("/student");
  expect(home("portal.parent.access", "portal.admin.access")).toBe("/admin");
  expect(home("fees.read")).toBeNull();
  expect(home()).toBeNull();
});
