import { describe, expect, it } from "vitest";
import { RESPONSE_HOURS } from "@/modules/family-desk/requests";
import { PERMISSIONS } from "@/modules/identity-access/permissions";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";

describe("family requests (Phase 46)", () => {
  it("answers faster for higher priorities", () => {
    expect(RESPONSE_HOURS.urgent).toBeLessThan(RESPONSE_HOURS.high);
    expect(RESPONSE_HOURS.high).toBeLessThan(RESPONSE_HOURS.normal);
    expect(RESPONSE_HOURS.normal).toBeLessThan(RESPONSE_HOURS.low);
  });

  it("gives managing requests only to roles that also read them, and none to teachers or families", () => {
    for (const role of ROLE_TEMPLATES) {
      const perms = role.permissions as readonly string[];
      if (perms.includes("complaints.manage"))
        expect(perms).toContain("complaints.read");
      if (["teacher", "parent", "student"].includes(role.key))
        expect(perms.some((p) => p.startsWith("complaints."))).toBe(false);
    }
    expect(Object.keys(PERMISSIONS)).toEqual(
      expect.arrayContaining(["complaints.read", "complaints.manage"]),
    );
  });
});
