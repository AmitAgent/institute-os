import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listInstitutes } from "@/modules/super-admin/institutes";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/** Phase 80 (ADR-0092): the student count of the institutes list, beside real enrollments of two institutes. */
let w: EducationWorld;
const globals = globalThis as Record<string, unknown>;

beforeAll(async () => {
  w = await educationWorld("p80l");
  globals.__instituteOsControl = w.handle;
}, 300_000);
afterAll(async () => {
  delete globals.__instituteOsControl;
  await w?.close();
});

describe("student count (80)", () => {
  it("counts each student with an active enrollment once, per institute", async () => {
    const expected = await w.sql<{ slug: string; n: number }>(
      `select t.slug, count(distinct e.student_id)::int as n from tenants t
        left join student_enrollments e on e.tenant_id = t.id and e.status = 'active' group by t.slug`,
    );
    const alpha = expected.find((e) => e.n > 0)!;
    expect(alpha).toBeDefined();
    const count = async () =>
      Object.fromEntries(
        (await listInstitutes()).map((i) => [
          i.slug,
          i.reachable ? i.students : null,
        ]),
      );
    expect(await count()).toEqual(
      Object.fromEntries(expected.map((e) => [e.slug, e.n])),
    );
  });
});
