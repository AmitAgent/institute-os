import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/modules/identity-access/permissions";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";
import { learningItemSchema } from "@/modules/learning/validators";
import nextConfig from "../../next.config";

const read = (p: string) => readFileSync(p, "utf8");
const ID = "1b2c3d4e-0000-4000-8000-000000000001";

describe("homework permissions (Phase 23, ADR-0030)", () => {
  it("teachers manage, principals and coordinators review, others have none", () => {
    for (const key of ["homework.read", "homework.manage", "homework.review"])
      expect(PERMISSIONS[key as keyof typeof PERMISSIONS]).toBeDefined();
    const of = (k: string) =>
      ROLE_TEMPLATES.find((t) => t.key === k)!.permissions;
    expect(of("teacher")).toContain("homework.manage");
    expect(of("teacher")).not.toContain("homework.review");
    expect(of("principal")).toContain("homework.review");
    for (const k of ["accountant", "parent", "student", "admission_assistant"])
      expect(of(k).some((p) => p.startsWith("homework."))).toBe(false);
  });
});

describe("homework actions and routes (23B.1)", () => {
  const source = read("src/app/(admin)/admin/homework/actions.ts");
  it("check the permission first and never take the institute or person from the form", () => {
    for (const name of [
      "createItemAction",
      "publishItemAction",
      "archiveItemAction",
    ]) {
      const body = source.slice(source.indexOf(`function ${name}`));
      expect(body.slice(0, 250), name).toContain(
        'await requirePermission("homework.read")',
      );
    }
    expect(source).not.toMatch(/tenantId|userId|branchScope|storageKey/);
  });

  it("serves files only through the service's signed link, never from a path the browser sends", () => {
    const route = read("src/app/(admin)/admin/homework/[itemId]/file/route.ts");
    expect(route).toContain('requireApiPermission("homework.read")');
    expect(route).toContain("staffLearningFileLink");
    expect(route).not.toMatch(/searchParams|storage_key|storageKey/);
  });

  it("lets uploads up to the 10 MB limit through the server action", () => {
    expect(nextConfig.experimental?.serverActions?.bodySizeLimit).toBe("11mb");
  });
});

describe("item validation", () => {
  const base = {
    kind: "homework" as const,
    title: "  Fractions   worksheet ",
    groups: [{ sectionId: ID }],
  };
  it("tidies the title and needs at least one group", () => {
    expect(learningItemSchema.parse(base).title).toBe("Fractions worksheet");
    expect(learningItemSchema.safeParse({ ...base, groups: [] }).success).toBe(
      false,
    );
  });
  it("refuses a due date on a resource and bad dates", () => {
    expect(
      learningItemSchema.safeParse({
        ...base,
        kind: "resource",
        dueOn: "2026-12-20",
      }).success,
    ).toBe(false);
    expect(
      learningItemSchema.safeParse({ ...base, dueOn: "2026-02-30" }).success,
    ).toBe(false);
    expect(
      learningItemSchema.safeParse({ ...base, groups: [{ sectionId: "x" }] })
        .success,
    ).toBe(false);
  });
});
