import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";

const read = (path: string) => readFileSync(path, "utf8");

describe("guardian portal access (Phase 19A.1)", () => {
  it("the parent role carries only the parent portal; guardians.portal is owner and principal only", () => {
    const byKey = Object.fromEntries(ROLE_TEMPLATES.map((t) => [t.key, t]));
    expect([...byKey.parent!.permissions]).toEqual(["portal.parent.access"]);
    const holders = ROLE_TEMPLATES.filter((t) =>
      t.permissions.includes("guardians.portal"),
    ).map((t) => t.key);
    expect(holders.sort()).toEqual(["owner", "principal"]);
  });
  it("both actions check guardians.portal first and never take a user or membership id from the form", () => {
    const actions = read("src/app/(admin)/admin/guardians/actions.ts");
    for (const name of [
      "createPortalAccessAction",
      "revokePortalAccessAction",
    ]) {
      const body = actions.slice(
        actions.indexOf(`export async function ${name}`),
      );
      expect(body).toMatch(
        /^[\s\S]{0,200}await requirePermission\("guardians\.portal"\)/,
      );
      const end = body.indexOf("\n}\n");
      expect(body.slice(0, end)).not.toMatch(/userId|membershipId/);
    }
  });
  it("the service never reactivates a removed membership and never logs the email", () => {
    const source = read("src/modules/students/portal-access.ts");
    expect(source).toMatch(
      /granted\.status !== "granted"\) throw new PortalAccountUnavailableError/,
    );
    expect(read("src/modules/identity-access/memberships.ts")).toMatch(
      /existing\.status !== "active"\) return \{ status: "removed" \}/,
    );
    expect(source).not.toMatch(/console\.\w+\(/);
    expect(source).not.toMatch(/newValues: \{[^}]*email/);
  });
  it("a parent-only member who lands on /admin is sent to /parent before the admin check", () => {
    const layout = read("src/app/(admin)/admin/layout.tsx");
    const parent = layout.indexOf('redirect("/parent")');
    const adminCheck = layout.indexOf(
      'requirePermission("portal.admin.access")',
    );
    expect(parent).toBeGreaterThan(-1);
    expect(parent).toBeLessThan(adminCheck);
    const parentLayout = read("src/app/(parent)/parent/layout.tsx");
    expect(parentLayout).toMatch(
      /requirePermission\("portal\.parent\.access"\)/,
    );
  });
});
