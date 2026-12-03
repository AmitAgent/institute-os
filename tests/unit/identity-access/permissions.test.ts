import { describe, expect, it } from "vitest";
import { sectionsForRole } from "@/lib/navigation";
import {
  ADMIN_SECTION_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_KEYS,
  isPermissionKey,
} from "@/modules/identity-access/permissions";
import {
  OWNER_ROLE_KEY,
  ROLE_TEMPLATES,
} from "@/modules/identity-access/role-templates";

describe("permission catalogue", () => {
  it("uses lowercase dotted keys with a description", () => {
    for (const key of PERMISSION_KEYS) {
      expect(key).toMatch(/^[a-z][a-z0-9_]*([.][a-z][a-z0-9_]*)+$/);
      expect(PERMISSIONS[key].description.length).toBeGreaterThan(5);
      expect(key.startsWith(`${PERMISSIONS[key].module}.`)).toBe(true);
    }
  });

  it("knows its own keys and nothing else", () => {
    expect(isPermissionKey("fees.read")).toBe(true);
    expect(isPermissionKey("fees.delete_everything")).toBe(false);
    expect(isPermissionKey("toString")).toBe(false);
    expect(isPermissionKey("__proto__")).toBe(false);
  });

  it("gives every admin section its own permission", () => {
    const sections = sectionsForRole("admin").map((s) => s.slug);
    for (const slug of sections) {
      expect(ADMIN_SECTION_PERMISSIONS[slug]).toBeDefined();
      expect(isPermissionKey(ADMIN_SECTION_PERMISSIONS[slug]!)).toBe(true);
    }
  });
});

describe("role templates", () => {
  it("only reference keys that exist in the catalogue, without duplicates", () => {
    for (const template of ROLE_TEMPLATES) {
      expect(new Set(template.permissions).size).toBe(
        template.permissions.length,
      );
      for (const key of template.permissions) {
        expect(isPermissionKey(key)).toBe(true);
      }
    }
    expect(new Set(ROLE_TEMPLATES.map((t) => t.key)).size).toBe(
      ROLE_TEMPLATES.length,
    );
  });

  it("lists every permission explicitly for the owner (no wildcard)", () => {
    const owner = ROLE_TEMPLATES.find((t) => t.key === OWNER_ROLE_KEY)!;
    expect([...owner.permissions].sort()).toEqual([...PERMISSION_KEYS].sort());
  });

  it("keeps changing access owner-only", () => {
    for (const template of ROLE_TEMPLATES) {
      if (template.key === OWNER_ROLE_KEY) continue;
      expect(template.permissions).not.toContain("staff.manage");
      expect(template.permissions).not.toContain("roles.manage");
    }
  });

  it("gives parent and student roles only their own portal", () => {
    const by = (key: string) =>
      ROLE_TEMPLATES.find((t) => t.key === key)!.permissions;
    expect(by("parent")).toEqual(["portal.parent.access"]);
    expect(by("student")).toEqual(["portal.student.access"]);
  });

  it("gives teachers no money permissions", () => {
    const teacher = ROLE_TEMPLATES.find((t) => t.key === "teacher")!;
    expect(teacher.permissions.some((k) => k.startsWith("fees."))).toBe(false);
  });
});

describe("documentation", () => {
  it("lists every permission key and role key in the ADR matrix", async () => {
    const { readFileSync } = await import("node:fs");
    const adr = readFileSync(
      "docs/decisions/0005-memberships-permissions.md",
      "utf8",
    );
    for (const key of PERMISSION_KEYS) expect(adr).toContain(`\`${key}\``);
    for (const template of ROLE_TEMPLATES) expect(adr).toContain(template.key);
  });
});
