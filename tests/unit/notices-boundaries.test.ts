import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { audiencesFromForm } from "@/modules/communications/form";
import { audienceSchema } from "@/modules/communications/validators";
import { toLocalInput } from "@/modules/communications/format";
import { PERMISSIONS } from "@/modules/identity-access/permissions";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";

const read = (p: string) => readFileSync(p, "utf8");
const ID = "1b2c3d4e-0000-4000-8000-000000000001";

describe("notice permissions (Phase 21, ADR-0028)", () => {
  it("exist, and teachers, accountants and parents have none", () => {
    expect(PERMISSIONS["notices.read"]).toBeDefined();
    expect(PERMISSIONS["notices.manage"]).toBeDefined();
    for (const key of ["teacher", "accountant", "parent", "student"]) {
      const template = ROLE_TEMPLATES.find((t) => t.key === key)!;
      expect(
        template.permissions.some((p) => p.startsWith("notices.")),
        key,
      ).toBe(false);
    }
  });
});

describe("notice actions (21A.2)", () => {
  const source = read("src/app/(admin)/admin/notices/actions.ts");
  it("check notices.manage first and never take the institute or person from the form", () => {
    for (const name of [
      "createNoticeAction",
      "updateNoticeAction",
      "publishNoticeAction",
      "expireNoticeAction",
    ]) {
      const body = source.slice(source.indexOf(`function ${name}`));
      expect(body.slice(0, 250), name).toContain(
        'await requirePermission("notices.manage")',
      );
    }
    expect(source).not.toMatch(/tenantId|userId|branchScope/);
  });
});

describe("notice services", () => {
  const source = read("src/modules/communications/notices.ts");
  it("check permissions first and never log", () => {
    for (const [name, key] of [
      ["createNoticeDraft", "notices.manage"],
      ["updateNoticeDraft", "notices.manage"],
      ["publishNotice", "notices.manage"],
      ["expireNotice", "notices.manage"],
      ["listNotices", "notices.read"],
      ["getNotice", "notices.read"],
    ] as const) {
      const body = source.slice(source.indexOf(`function ${name}(`));
      expect(body.slice(0, 300), name).toContain(
        `assertCan(context, "${key}")`,
      );
    }
    expect(source).not.toMatch(/console\.\w+\(/);
  });
  it("the guardian resolver takes no audience facts from its caller", () => {
    const resolver = read("src/modules/communications/audience.ts");
    const signature = resolver.slice(
      resolver.indexOf("export async function listNoticesForGuardian"),
      resolver.indexOf("): Promise<GuardianNotice[]>"),
    );
    expect(signature).toMatch(/tenantId: string,\s*guardianId: string,?\s*$/);
  });
});

describe("notice form parsing", () => {
  it("reads the institute box and the multi-selects only", () => {
    const form = new FormData();
    form.set("institute", "on");
    form.append("section", ID);
    form.append("batch", "");
    form.set("tenantId", "x");
    expect(audiencesFromForm(form)).toEqual([
      { scope: "institute" },
      { scope: "section", targetId: ID },
    ]);
  });
  it("an audience needs a target exactly when it is not the whole institute", () => {
    expect(audienceSchema.safeParse({ scope: "institute" }).success).toBe(true);
    expect(
      audienceSchema.safeParse({ scope: "institute", targetId: ID }).success,
    ).toBe(false);
    expect(audienceSchema.safeParse({ scope: "class" }).success).toBe(false);
    expect(
      audienceSchema.safeParse({ scope: "nobody", targetId: ID }).success,
    ).toBe(false);
  });
  it("shows stored times in the institute's zone for editing", () => {
    expect(toLocalInput(new Date("2026-12-11T03:30:00Z"), "Asia/Kolkata")).toBe(
      "2026-12-11T09:00",
    );
    expect(toLocalInput(null, "Asia/Kolkata")).toBe("");
  });
});
