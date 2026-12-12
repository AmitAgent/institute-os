import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import {
  carryonFiles,
  findBoundaryViolations,
  importsOf,
} from "../../scripts/carryon-boundary";
import { PERMISSIONS } from "@/modules/identity-access/permissions";
import {
  OWNER_ROLE_KEY,
  ROLE_TEMPLATES,
} from "@/modules/identity-access/role-templates";
import {
  budgetSchema,
  brandingSchema,
  formatMicroUsd,
} from "@/modules/ai-carryon/validators";

describe("CarryON module boundary (Phase 29, ADR-0036)", () => {
  it("the CarryON code in the repository keeps to its allow list", () => {
    const files = carryonFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(findBoundaryViolations(files)).toEqual([]);
  });

  it("fails on an ERP module import, static or dynamic", () => {
    const v = findBoundaryViolations([
      {
        path: "src/modules/ai-carryon/bad.ts",
        source: `import { listStudents } from "@/modules/students";\nconst f = await import("@/modules/finance/reports");\nexport { x } from "@/modules/attendance";`,
      },
    ]);
    expect(v.map((x) => x.specifier)).toEqual([
      "@/modules/students",
      "@/modules/finance/reports",
      "@/modules/attendance",
    ]);
  });

  it("fails on the combined schema object and on ERP table files", () => {
    const v = findBoundaryViolations([
      {
        path: "src/modules/ai-carryon/bad.ts",
        source: `import { getDb, schema } from "@/lib/db";\nimport { students } from "@/lib/db/schema/students";\nconst rows = db.select().from(schema.guardians);`,
      },
    ]);
    expect(v.map((x) => x.why)).toEqual([
      "imports the combined schema (every ERP table)",
      "not on the CarryON allow list",
      "reads a table through the combined schema",
    ]);
  });

  it("fails when a relative import leaves the CarryON folder, and integrations may not reach modules", () => {
    const v = findBoundaryViolations([
      {
        path: "src/modules/ai-carryon/bad.ts",
        source: `import { x } from "../finance/money";\nimport { y } from "./errors";`,
      },
      {
        path: "src/integrations/ai-providers/bad.ts",
        source: `import { writeAuditLog } from "@/modules/audit";`,
      },
    ]);
    expect(v.map((x) => x.specifier)).toEqual([
      "../finance/money",
      "@/modules/audit",
    ]);
  });

  it("reads multi-line and type-only imports", () => {
    expect(
      importsOf(
        `import type {\n  A,\n  B,\n} from "@/modules/finance";\nimport "server-only";`,
      ).map((i) => i.specifier),
    ).toEqual(["@/modules/finance", "server-only"]);
  });

  it("is enforced in CI", () => {
    expect(readFileSync(".github/workflows/ci.yml", "utf8")).toContain(
      "npm run check:boundary",
    );
  });
});

describe("CarryON permissions", () => {
  it("carryon.read and carryon.manage exist and only the owner template has them", () => {
    for (const key of ["carryon.read", "carryon.manage"] as const) {
      expect(PERMISSIONS[key]).toBeDefined();
      for (const t of ROLE_TEMPLATES)
        expect(t.permissions.includes(key), `${t.key} ${key}`).toBe(
          t.key === OWNER_ROLE_KEY,
        );
    }
  });
});

describe("CarryON validators", () => {
  it("budget: dollars to micro dollars, at most 1000 a month", () => {
    expect(
      budgetSchema.parse({ monthlyLimitUsd: "12.5" }).monthlyLimitUsd,
    ).toBe(12_500_000);
    expect(budgetSchema.parse({ monthlyLimitUsd: "0" }).monthlyLimitUsd).toBe(
      0,
    );
    expect(budgetSchema.safeParse({ monthlyLimitUsd: "1000.01" }).success).toBe(
      false,
    );
    expect(budgetSchema.safeParse({ monthlyLimitUsd: "-1" }).success).toBe(
      false,
    );
    expect(budgetSchema.safeParse({ monthlyLimitUsd: "1e3" }).success).toBe(
      false,
    );
  });
  it("formats money rounding up to the cent", () => {
    expect(formatMicroUsd(0)).toBe("$0.00");
    expect(formatMicroUsd(1)).toBe("$0.01");
    expect(formatMicroUsd(12_500_000)).toBe("$12.50");
  });
  it("branding: hashtags get a #, links must be web links, blanks become null", () => {
    const parsed = brandingSchema.parse({
      displayName: " Amit Coaching ",
      defaultLanguage: "hi",
      defaultHashtags: ["physics", "#Class10"],
      socialLinks: ["https://youtube.com/@example"],
      contactPhone: "",
      websiteUrl: "",
    });
    expect(parsed.displayName).toBe("Amit Coaching");
    expect(parsed.defaultHashtags).toEqual(["#physics", "#Class10"]);
    expect(parsed.contactPhone).toBeNull();
    expect(parsed.websiteUrl).toBeNull();
    expect(
      brandingSchema.safeParse({
        displayName: "X",
        defaultLanguage: "en",
        socialLinks: ["javascript:alert(1)"],
      }).success,
    ).toBe(false);
    expect(
      brandingSchema.safeParse({
        displayName: "X",
        defaultLanguage: "en",
        defaultHashtags: ["two words"],
      }).success,
    ).toBe(false);
  });
});
