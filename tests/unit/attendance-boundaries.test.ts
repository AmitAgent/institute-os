import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { marksFromForm } from "@/modules/attendance/form";
import {
  groupKey,
  parseGroupKey,
  sessionLabelSchema,
} from "@/modules/attendance/validators";
import { PERMISSIONS } from "@/modules/identity-access/permissions";
import {
  OWNER_ROLE_KEY,
  ROLE_TEMPLATES,
} from "@/modules/identity-access/role-templates";

const read = (p: string) => readFileSync(p, "utf8");
const ID = "1b2c3d4e-0000-4000-8000-000000000001";

describe("attendance permissions (Phase 20, ADR-0027)", () => {
  it("only the owner template may correct; the teacher template may not review", () => {
    expect(PERMISSIONS["attendance.correct"]).toBeDefined();
    expect(PERMISSIONS["attendance.review"]).toBeDefined();
    for (const template of ROLE_TEMPLATES) {
      expect(
        template.permissions.includes("attendance.correct"),
        template.key,
      ).toBe(template.key === OWNER_ROLE_KEY);
    }
    const teacher = ROLE_TEMPLATES.find((t) => t.key === "teacher")!;
    expect(teacher.permissions).toContain("attendance.manage");
    expect(teacher.permissions).not.toContain("attendance.review");
  });
});

describe("attendance actions (20A.2)", () => {
  const source = read("src/app/(admin)/admin/attendance/actions.ts");
  it("check the permission first and never take the institute or person from the form", () => {
    for (const name of ["openSessionAction", "saveMarksAction"]) {
      const body = source.slice(source.indexOf(`function ${name}`));
      expect(body.slice(0, 250), name).toContain(
        'await requirePermission("attendance.manage")',
      );
    }
    const correct = source.slice(source.indexOf("function correctMarkAction"));
    expect(correct.slice(0, 250)).toContain(
      'await requirePermission("attendance.correct")',
    );
    expect(source).not.toMatch(/tenantId|userId|branchId/);
  });
  it("only export async functions (a server action file)", () => {
    expect(source.startsWith('"use server";')).toBe(true);
    const exported = [...source.matchAll(/^export (\w+ )*(\w+)/gm)].map(
      (m) => m[0],
    );
    for (const line of exported) expect(line).toMatch(/^export async function/);
  });
});

describe("attendance services", () => {
  const source = read("src/modules/attendance/sessions.ts");
  it("never delete, never log, and check scope before writing", () => {
    expect(source).not.toMatch(/\.delete\(/);
    expect(source).not.toMatch(/console\.\w+\(/);
    expect(source).not.toMatch(/input\.tenantId|data\.tenantId/);
    for (const name of [
      "openAttendanceSession",
      "saveAttendanceDraft",
      "submitAttendanceSession",
    ]) {
      const body = source.slice(source.indexOf(`function ${name}`));
      expect(body.slice(0, 300), name).toContain(
        'assertCan(context, "attendance.manage")',
      );
    }
    expect(
      source.slice(
        source.indexOf("function listSubmittedSessions"),
        source.indexOf("function listSubmittedSessions") + 300,
      ),
    ).toContain('assertCan(context, "attendance.review")');
  });
});

describe("marking form parsing", () => {
  it("reads only mark: fields", () => {
    const form = new FormData();
    form.set("sessionId", ID);
    form.set(`mark:${ID}`, "late");
    form.set("tenantId", "x");
    expect(marksFromForm(form)).toEqual([{ enrollmentId: ID, status: "late" }]);
  });
  it("group keys round-trip and refuse anything else", () => {
    expect(parseGroupKey(`section:${ID}`)).toEqual({ sectionId: ID });
    expect(parseGroupKey(`batch:${ID}`)).toEqual({ batchId: ID });
    expect(groupKey({ batchId: ID })).toBe(`batch:${ID}`);
    for (const bad of ["", "section:", `class:${ID}`, "batch:nope"]) {
      expect(parseGroupKey(bad)).toBeNull();
    }
  });
  it("session labels default to Day and collapse spaces", () => {
    expect(sessionLabelSchema.parse("")).toBe("Day");
    expect(sessionLabelSchema.parse("  Period   1 ")).toBe("Period 1");
    expect(sessionLabelSchema.safeParse("x".repeat(41)).success).toBe(false);
  });
});
