import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const files = ["courses.ts", "batches.ts"];
const read = (f: string) =>
  readFileSync(`src/modules/academics-coaching/${f}`, "utf8");

describe("coaching services (Phase 13A)", () => {
  it("never take the institute from their input", () => {
    for (const f of files) {
      expect(read(f), f).not.toMatch(/input\.tenantId|data\.tenantId/);
      expect(read(f), f).toMatch(/context\.tenantId/);
    }
  });
  it("check a permission first in every exported function", () => {
    for (const f of files) {
      const source = read(f);
      const names = [...source.matchAll(/export async function (\w+)/g)].map(
        (m) => m[1]!,
      );
      expect(names.length, f).toBeGreaterThan(0);
      for (const name of names) {
        const body = source.slice(
          source.indexOf(`export async function ${name}`),
        );
        expect(body.slice(0, 500), `${f}:${name}`).toMatch(/assertCan\(/);
      }
    }
  });
  it("only delete the weekly slots and the subject links, never a course or a batch", () => {
    for (const f of files) {
      const deletes = [...read(f).matchAll(/\.delete\((\w+)\)/g)].map(
        (m) => m[1],
      );
      for (const target of deletes) expect(["sl", "link"]).toContain(target);
    }
  });
  it("do not log", () => {
    for (const f of [...files, "errors.ts", "validators.ts"])
      expect(read(f), f).not.toMatch(/console\.\w+\(/);
  });
});
