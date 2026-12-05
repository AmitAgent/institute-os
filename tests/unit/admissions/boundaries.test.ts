import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");
const moduleFiles = readdirSync("src/modules/admissions").map(
  (f) => `src/modules/admissions/${f}`,
);

describe("admissions module boundaries", () => {
  it("keeps the public path free of staff, sign-in and audit code", () => {
    for (const file of [
      "src/modules/admissions/public-submit.ts",
      "src/modules/admissions/rate-limit.ts",
      "src/app/(public)/admissions/page.tsx",
      "src/app/(public)/admissions/enquiry/page.tsx",
      "src/components/admissions/enquiry-form.tsx",
    ]) {
      const source = read(file);
      for (const forbidden of [
        "@/modules/identity-access",
        "@/modules/audit",
        "@/modules/admissions/staff",
        "@/modules/organisation",
      ]) {
        expect(source, `${file} imports ${forbidden}`).not.toContain(
          `"${forbidden}`,
        );
      }
    }
  });

  it("writes only the enquiry from the public service", () => {
    const source = read("src/modules/admissions/public-submit.ts");
    const inserts = [...source.matchAll(/\.insert\(([^)]*)\)/g)].map(
      (m) => m[1],
    );
    expect(inserts).toEqual(["schema.admissionEnquiries"]);
    expect(source).not.toMatch(/\.(update|delete)\(/);
  });

  it("never logs from the service modules (names, phones and messages stay out of logs)", () => {
    for (const file of moduleFiles) {
      expect(read(file), file).not.toMatch(/console\./);
    }
  });

  it("keeps database code out of browser components", () => {
    for (const file of ["enquiry-form.tsx", "status-form.tsx"]) {
      expect(read(`src/components/admissions/${file}`)).not.toContain(
        "@/lib/db",
      );
    }
  });
});
