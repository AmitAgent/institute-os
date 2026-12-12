import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";
import {
  parseTimetableGroupKey,
  slotSchema,
} from "@/modules/timetable/timetable";

const read = (p: string) => readFileSync(p, "utf8");
const ID = "1b2c3d4e-0000-4000-8000-000000000001";

describe("timetable permissions (Phase 24, ADR-0031)", () => {
  it("principals and coordinators plan, teachers read and record progress, others nothing", () => {
    const of = (k: string) =>
      ROLE_TEMPLATES.find((t) => t.key === k)!.permissions;
    for (const k of ["principal", "branch_coordinator"])
      expect(of(k)).toContain("timetable.manage");
    expect(of("teacher")).toContain("timetable.read");
    expect(of("teacher")).not.toContain("timetable.manage");
    expect(of("teacher")).toContain("syllabus.progress");
    expect(of("teacher")).not.toContain("syllabus.manage");
    expect(of("principal")).not.toContain("syllabus.progress");
    for (const k of ["accountant", "parent", "student"])
      expect(of(k).some((p) => /^(timetable|syllabus)\./.test(p))).toBe(false);
  });
});

describe("timetable actions (24A.2)", () => {
  const source = read("src/app/(admin)/admin/timetable/actions.ts");
  it("check timetable.manage first and never take the institute or person from the form", () => {
    for (const name of [
      "addRoomAction",
      "addPeriodAction",
      "addSlotAction",
      "removeSlotAction",
      "retireSlotAction",
      "publishGroupAction",
      "copyBatchAction",
    ]) {
      const body = source.slice(source.indexOf(`function ${name}`));
      expect(body.slice(0, 200), name).toContain(
        'await requirePermission("timetable.manage")',
      );
    }
    for (const [name, key] of [
      ["addUnitAction", "syllabus.manage"],
      ["recordProgressAction", "syllabus.progress"],
    ] as const) {
      const body = source.slice(source.indexOf(`function ${name}`));
      expect(body.slice(0, 200), name).toContain(
        `await requirePermission("${key}")`,
      );
    }
    expect(source).not.toMatch(
      /tenantId|userId|branchScope|updatedBy|completedOn/,
    );
  });
});

describe("slot input", () => {
  it("reads group keys strictly", () => {
    expect(parseTimetableGroupKey(`section:${ID}`)).toEqual({ sectionId: ID });
    expect(parseTimetableGroupKey(`batch:${ID}`)).toEqual({ batchId: ID });
    expect(parseTimetableGroupKey(`room:${ID}`)).toBeNull();
    expect(parseTimetableGroupKey("section:x")).toBeNull();
  });
  it("needs a period or both times, in order", () => {
    const base = { group: { sectionId: ID }, weekday: "1" };
    expect(slotSchema.safeParse({ ...base, periodId: ID }).success).toBe(true);
    expect(
      slotSchema.safeParse({ ...base, startsAt: "09:00", endsAt: "09:40" })
        .success,
    ).toBe(true);
    expect(slotSchema.safeParse({ ...base, startsAt: "09:00" }).success).toBe(
      false,
    );
    expect(
      slotSchema.safeParse({ ...base, startsAt: "09:40", endsAt: "09:00" })
        .success,
    ).toBe(false);
    expect(
      slotSchema.safeParse({ ...base, weekday: "8", periodId: ID }).success,
    ).toBe(false);
    expect(
      slotSchema.safeParse({ ...base, startsAt: "9:00", endsAt: "10:00" })
        .success,
    ).toBe(false);
  });
});
