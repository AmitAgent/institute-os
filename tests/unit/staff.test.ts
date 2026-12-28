import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { navForRole } from "@/lib/navigation";
import { messages } from "@/lib/messages";
import { ADMIN_SECTION_PERMISSIONS } from "@/modules/identity-access/permissions";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";
import {
  MembershipAlreadyLinkedError,
  MembershipUnavailableError,
  StaffAlreadyLinkedError,
  StaffArchivedError,
  StaffBranchUnavailableError,
  StaffNotFoundError,
} from "@/modules/staff/errors";
import { staffSchema } from "@/modules/staff/validators";

vi.mock("server-only", () => ({}));

const read = (p: string) => readFileSync(p, "utf8");
const branch = "4b1c3a8e-2f2d-4c3a-9a6e-0d6f1b2c3d4e";
const valid = {
  fullName: "  Ravi Sharma ",
  homeBranchId: branch,
  employmentStatus: "active" as const,
};

describe("staff validation (Phase 14A)", () => {
  it("accepts a minimal record and trims the name", () => {
    const data = staffSchema.parse(valid);
    expect(data.fullName).toBe("Ravi Sharma");
    expect(data.subjectExpertise).toBeUndefined();
  });
  it("treats empty optional form fields as not given", () => {
    const data = staffSchema.parse({
      ...valid,
      subjectExpertise: "  ",
      joinedOn: "",
      leftOn: "",
    });
    expect(data).toMatchObject({
      subjectExpertise: undefined,
      joinedOn: undefined,
      leftOn: undefined,
    });
  });
  it.each([
    [{ fullName: " " }, "fullName"],
    [{ fullName: "x".repeat(101) }, "fullName"],
    [{ homeBranchId: "north" }, "homeBranchId"],
    [{ employmentStatus: "fired" }, "employmentStatus"],
    [{ subjectExpertise: "x".repeat(201) }, "subjectExpertise"],
    [{ joinedOn: "2026-02-30" }, "joinedOn"],
    [{ joinedOn: "10/01/2026" }, "joinedOn"],
    [{ leftOn: "2026-01-01" }, "leftOn"],
    [
      {
        employmentStatus: "left",
        joinedOn: "2026-05-01",
        leftOn: "2026-04-01",
      },
      "leftOn",
    ],
  ])("refuses %o", (change, field) => {
    const result = staffSchema.safeParse({ ...valid, ...change });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path[0])).toContain(field);
  });
  it("accepts a leaving date for someone who has left", () => {
    expect(
      staffSchema.safeParse({
        ...valid,
        employmentStatus: "left",
        joinedOn: "2024-06-01",
        leftOn: "2026-03-31",
      }).success,
    ).toBe(true);
  });
  it("has no payroll or salary fields", () => {
    const keys = Object.keys(staffSchema.shape);
    expect(keys.sort()).toEqual(
      [
        "employmentStatus",
        "fullName",
        "homeBranchId",
        "joinedOn",
        "leftOn",
        "subjectExpertise",
        "staffType",
        "staffTypeOther",
        "emergencyContactName",
        "emergencyContactRelation",
        "emergencyContactPhone",
      ].sort(),
    );
  });
});

describe("staff actions", () => {
  const source = read("src/app/(admin)/admin/staff/actions.ts");
  const names = [...source.matchAll(/export async function (\w+)/g)].map(
    (m) => m[1]!,
  );

  it("are the six thin actions", () => {
    expect(names).toEqual([
      "createStaffAction",
      "updateStaffAction",
      "archiveStaffAction",
      "restoreStaffAction",
      "linkStaffAccountAction",
      "unlinkStaffAccountAction",
    ]);
    expect(source.startsWith('"use server"')).toBe(true);
  });
  it("check staff.manage before reading the form", () => {
    for (const name of names) {
      const body = source.slice(source.indexOf(`function ${name}`));
      const first = body.indexOf("requirePermission(");
      expect(body.slice(0, first), name).not.toMatch(/formText|form\.get/);
      expect(body.slice(first, first + 40), name).toContain('"staff.manage"');
    }
  });
  it("never take the institute, a user or a permission from the form", () => {
    expect(source).not.toMatch(/["'](tenantId|userId|permission|roleKey)["']/);
  });
  it("send every failure through the safe mapping and never log", () => {
    expect(source.match(/staffFailureState\(error/g)).toHaveLength(6);
    expect(source).not.toMatch(/console\.\w+\(/);
  });
});

describe("staff services", () => {
  const source = read("src/modules/staff/staff.ts");
  it("check permissions first in every changing service", () => {
    for (const name of [
      "createStaff",
      "updateStaff",
      "setArchived",
      "listLinkableAccounts",
      "linkStaffAccount",
      "unlinkStaffAccount",
      "listStaffBranchOptions",
    ]) {
      const body = source.slice(source.indexOf(`function ${name}`));
      expect(body.slice(0, 250), name).toContain(
        'assertCan(context, "staff.manage")',
      );
    }
  });
  it("never take the institute from input, never delete, never log values", () => {
    expect(source).not.toMatch(/input\.tenantId|data\.tenantId/);
    expect(source).not.toMatch(/\.delete\(/);
    expect(source).not.toMatch(/newValues: \{[^}]*fullName/);
  });
});

describe("staff failure messages", () => {
  afterEach(() => vi.restoreAllMocks());
  it("shows each known problem with its own message", async () => {
    const { staffFailureState } =
      await import("@/app/(admin)/admin/staff/failure");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const error of [
      new StaffNotFoundError(),
      new StaffArchivedError(),
      new StaffBranchUnavailableError(),
      new MembershipUnavailableError(),
      new MembershipAlreadyLinkedError(),
      new StaffAlreadyLinkedError(),
    ]) {
      expect(staffFailureState(error), error.name).toMatchObject({
        status: "error",
        message: error.message,
      });
    }
    expect(spy).not.toHaveBeenCalled();
  });
  it("points branch and account problems at their field", async () => {
    const { staffFailureState } =
      await import("@/app/(admin)/admin/staff/failure");
    expect(staffFailureState(new StaffBranchUnavailableError())).toMatchObject({
      fieldErrors: { homeBranchId: expect.any(String) },
    });
    expect(staffFailureState(new MembershipUnavailableError())).toMatchObject({
      fieldErrors: { membershipId: expect.any(String) },
    });
  });
  it("hides an unexpected error and logs only its kind", async () => {
    const { staffFailureState } =
      await import("@/app/(admin)/admin/staff/failure");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const state = staffFailureState(
      new Error("insert into staff values ('Ravi Sharma')"),
    );
    expect(state).toMatchObject({
      message: "Something went wrong. Please try again.",
    });
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/Ravi/);
  });
});

describe("staff navigation and permissions", () => {
  it("adds a Staff section behind staff.read", () => {
    expect(ADMIN_SECTION_PERMISSIONS.staff).toBe("staff.read");
    expect(navForRole("admin").map((i) => i.slug)).toContain("staff");
    expect(messages.nav.staff).toBe("Staff");
  });
  it("gives teachers no staff permission (they see only their own profile)", () => {
    const teacher = ROLE_TEMPLATES.find((t) => t.key === "teacher")!;
    expect(teacher.permissions).not.toContain("staff.read");
    expect(teacher.permissions).not.toContain("staff.manage");
  });
});

describe("assignment validation (Phase 14B.1)", () => {
  const id = "4b1c3a8e-2f2d-4c3a-9a6e-0d6f1b2c3d4e";
  it("accepts a class teacher of a section and a subject teacher of a batch", async () => {
    const { teacherAssignmentSchema } =
      await import("@/modules/staff/validators");
    expect(
      teacherAssignmentSchema.safeParse({
        staffId: id,
        kind: "class_teacher",
        sectionId: id,
        startsOn: "2026-04-01",
      }).success,
    ).toBe(true);
    expect(
      teacherAssignmentSchema.safeParse({
        staffId: id,
        kind: "subject_teacher",
        batchId: id,
        subjectId: id,
        startsOn: "2026-04-01",
        endsOn: "",
      }).success,
    ).toBe(true);
  });
  it.each([
    [{ kind: "class_teacher", sectionId: id, batchId: id }, "sectionId"],
    [{ kind: "class_teacher" }, "sectionId"],
    [{ kind: "class_teacher", sectionId: id, subjectId: id }, "kind"],
    [{ kind: "class_teacher", batchId: id }, "kind"],
    [{ kind: "subject_teacher", sectionId: id }, "subjectId"],
    [
      {
        kind: "subject_teacher",
        sectionId: id,
        subjectId: id,
        endsOn: "2026-03-31",
      },
      "endsOn",
    ],
  ])("refuses %o", async (change, field) => {
    const { teacherAssignmentSchema } =
      await import("@/modules/staff/validators");
    const result = teacherAssignmentSchema.safeParse({
      staffId: id,
      startsOn: "2026-04-01",
      ...change,
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path[0])).toContain(field);
  });
});

describe("assignment services (Phase 14B.1)", () => {
  const source = read("src/modules/staff/assignments.ts");
  it.each([
    ["assignStaffToBranchProgram", 'assertCan(context, "staff.manage")'],
    ["endStaffAssignment", 'assertCan(context, "staff.manage")'],
    ["listStaffAssignments", 'assertCan(context, "staff.read")'],
    ["assignTeacher", 'assertCan(context, "academics.manage")'],
    ["endTeacherAssignment", 'assertCan(context, "academics.manage")'],
    ["listTeacherAssignments", 'assertCan(context, "academics.read")'],
  ])("%s checks its permission first", (name, check) => {
    const body = source.slice(source.indexOf(`function ${name}`));
    expect(body.slice(0, 500)).toContain(check);
  });
  it("never takes the institute, branch, program or course from input, and never deletes", () => {
    expect(source).not.toMatch(
      /(tenantId|branchId|branchProgramId|courseId): data\./,
    );
    expect(source).not.toMatch(/\.delete\(/);
  });
  it("the scope helper answers false instead of throwing, and checks branch scope", () => {
    const helper = read("src/modules/staff/teaching-scope.ts");
    expect(helper).not.toMatch(/throw /);
    expect(helper).toContain("canAccessBranch(context");
    expect(helper).toContain("eq(st.membershipId, context.membershipId)");
  });
});

describe("assignment actions (Phase 14B.2)", () => {
  const source = read("src/app/(admin)/admin/staff/assignment-actions.ts");
  const names = [...source.matchAll(/export async function (\w+)/g)].map(
    (m) => m[1]!,
  );
  const expected: Record<string, string> = {
    assignStaffPairAction: "staff.manage",
    endStaffAssignmentAction: "staff.manage",
    assignTeacherAction: "academics.manage",
    endTeacherAssignmentAction: "academics.manage",
  };

  it("are the four thin actions", () => {
    expect(names).toEqual(Object.keys(expected));
    expect(source.startsWith('"use server"')).toBe(true);
  });
  it("check their permission before reading the form", () => {
    for (const name of names) {
      const body = source.slice(source.indexOf(`function ${name}`));
      const first = body.indexOf("requirePermission(");
      expect(body.slice(0, first), name).not.toMatch(/formText|form\.get/);
      expect(body.slice(first, first + 45), name).toContain(
        `"${expected[name]}"`,
      );
    }
  });
  it("never take the institute, a user, a branch, a program or a course from the form", () => {
    expect(source).not.toMatch(
      /["'](tenantId|userId|branchId|programId|courseId)["']/,
    );
  });
  it("send every failure through the safe mapping and never log", () => {
    expect(source.match(/staffFailureState\(error, form\)/g)).toHaveLength(4);
    expect(source).not.toMatch(/console\.\w+\(/);
  });
});

describe("assignment failure messages (Phase 14B.2)", () => {
  afterEach(() => vi.restoreAllMocks());
  it("shows each assignment problem with its own message", async () => {
    const errors = await import("@/modules/staff/errors");
    const { staffFailureState } =
      await import("@/app/(admin)/admin/staff/failure");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const error of [
      new errors.StaffUnavailableError(),
      new errors.TeachingGroupUnavailableError(),
      new errors.TeachingSubjectMismatchError(),
      new errors.NoStaffAssignmentError(),
      new errors.AssignmentOverlapError(),
      new errors.ClassTeacherTakenError(),
      new errors.StaffAssignmentNotFoundError(),
      new errors.AssignmentAlreadyEndedError(),
      new errors.InvalidEndDateError(),
    ]) {
      expect(staffFailureState(error), error.name).toMatchObject({
        status: "error",
        message: error.message,
      });
    }
    expect(spy).not.toHaveBeenCalled();
    expect(
      staffFailureState(new errors.TeachingSubjectMismatchError()),
    ).toMatchObject({ fieldErrors: { subjectId: expect.any(String) } });
    expect(staffFailureState(new errors.InvalidEndDateError())).toMatchObject({
      fieldErrors: { endsOn: expect.any(String) },
    });
  });
});

describe("assignment screens (Phase 14B.2)", () => {
  it("the section and batch pages show teachers only with staff.read, and add only with academics.manage", () => {
    for (const page of [
      "src/app/(admin)/admin/academics/sections/[sectionId]/page.tsx",
      "src/app/(admin)/admin/academics/coaching/batches/[batchId]/page.tsx",
    ]) {
      const source = read(page);
      expect(source, page).toContain(
        'const seesTeachers = can(access, "staff.read")',
      );
      expect(source, page).toContain(
        "const canAssign = seesTeachers && canManage",
      );
      expect(source, page).toContain("TeacherAssignmentTable");
    }
  });
  it("the role choices are the two kinds the database accepts", async () => {
    const { sectionRoleOptions } = await import("@/modules/staff/format");
    expect(sectionRoleOptions.map((o) => o.value)).toEqual([
      "class_teacher",
      "subject_teacher",
    ]);
  });
});
