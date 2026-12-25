import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyPath } from "@/modules/identity-access/routes";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });

/** Modules a parent page may import: the access layer, session glue and pure formatting. */
const ALLOWED = new Set([
  "@/modules/parent-portal",
  // The receipt route: the guarded download, and the institute's printed details (19B).
  "@/modules/parent-portal/receipt-download",
  "@/modules/finance/receipt-pdf",
  "@/modules/identity-access/context",
  "@/modules/identity-access/navigation-access",
  "@/modules/tenancy/current",
  "@/modules/finance/format",
  "@/modules/finance/money",
  "@/modules/students/format",
  // The preferences form action (21B): form result shapes and reading text from a form. No data access.
  "@/modules/organisation/form-state",
  "@/modules/students/form-data",
  // Phase 46 request actions: turning a service error into a form message. No data access.
  "@/modules/family-desk/action-errors",
  // Phase 51 meeting actions: the same, for meeting errors. No data access.
  "@/modules/meetings/action-errors",
  // Phase 62 practice actions: turning a practice error into a short code. No data access.
  "@/modules/education/practice-notices",
  // Phase 75: draws a certificate or card PDF from data the parent-portal module already checked. No data access.
  "@/modules/students/certificate-pdf",
  // Phase 79: the institute's own payment gateway (is it on, and the keys the server uses). No student data.
  "@/modules/service-accounts/providers",
]);

describe("parent portal boundaries (Phase 19A.2)", () => {
  const pages = files("src/app/(parent)").filter((f) => /\.tsx?$/.test(f));

  it("parent pages read student data only through the parent-portal module", () => {
    const offending: string[] = [];
    for (const file of pages) {
      for (const [, spec] of readFileSync(file, "utf8").matchAll(
        /from\s+"(@\/modules\/[^"]+)"/g,
      )) {
        if (!ALLOWED.has(spec!)) offending.push(`${file}: ${spec}`);
      }
      expect(readFileSync(file, "utf8")).not.toMatch(/@\/lib\/db\/schema/);
    }
    expect(offending).toEqual([]);
  });

  it("the unchecked receipt loader is used only by finance and the parent download, which checks first", () => {
    const callers = files("src")
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) =>
        readFileSync(f, "utf8").includes("loadReceiptAfterAccessCheck"),
      )
      .sort();
    expect(callers).toEqual([
      "src/modules/finance/receipts.ts",
      "src/modules/parent-portal/receipt-download.ts",
    ]);
    const download = readFileSync(
      "src/modules/parent-portal/receipt-download.ts",
      "utf8",
    );
    expect(download.indexOf("listMyChildReceipts(")).toBeLessThan(
      download.indexOf("loadReceiptAfterAccessCheck("),
    );
    expect(
      readFileSync("src/modules/parent-portal/index.ts", "utf8"),
    ).not.toMatch(/receipt-download/);
  });

  it("the parent receipt route needs portal.parent.access and returns private no-store PDFs", () => {
    const route = readFileSync(
      "src/app/(parent)/parent/children/[studentId]/receipts/[paymentId]/route.ts",
      "utf8",
    );
    expect(route).toMatch(/requireApiPermission\("portal\.parent\.access"\)/);
    expect(route).toMatch(/private, no-store/);
  });

  it("every parent page checks portal.parent.access itself", () => {
    for (const file of pages.filter((f) => f.endsWith("page.tsx"))) {
      expect(readFileSync(file, "utf8"), file).toMatch(
        /requirePermission\("portal\.parent\.access"\)/,
      );
    }
  });

  it("the access layer finds the guardian only from the session's membership and children only from verified links", () => {
    const source = readFileSync(
      "src/modules/parent-portal/children.ts",
      "utf8",
    );
    expect(source).toMatch(
      /eq\(schema\.guardians\.membershipId, context\.membershipId\)/,
    );
    expect(source).toMatch(/listStudentsGuardianMayAccess/);
    expect(source).not.toMatch(/guardianId: string[,)]/);
    expect(source).not.toMatch(/\.insert\(|\.update\(|\.delete\(|console\./);
  });

  it("/parent and everything under it is a protected page", () => {
    for (const p of [
      "/parent",
      "/parent/children/x",
      "//parent/",
      "/parent/fees",
    ]) {
      expect(classifyPath(p)).toBe("protected-page");
    }
  });
});
