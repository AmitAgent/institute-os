import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseStaffType,
  STAFF_TYPES,
  staffTypeLabel,
} from "@/modules/staff/format";
import { staffSchema } from "@/modules/staff/validators";

const base = {
  fullName: "Test Person",
  homeBranchId: "00000000-0000-4000-8000-000000000001",
  employmentStatus: "active" as const,
};
const paths = (input: object) =>
  staffSchema
    .safeParse({ ...base, ...input })
    .error?.issues.map((i) => i.path.join(".")) ?? [];

describe("staff type and emergency contact validation", () => {
  it("accepts every type, and no type", () => {
    for (const staffType of ["", ...STAFF_TYPES])
      expect(paths({ staffType })).toEqual([]);
    expect(paths({ staffType: "pilot" })).toEqual(["staffType"]);
  });

  it("limits the words for another type", () => {
    expect(
      paths({ staffType: "other", staffTypeOther: "x".repeat(61) }),
    ).toEqual(["staffTypeOther"]);
  });

  it("needs a name and a phone once any part of the contact is given", () => {
    expect(paths({ emergencyContactRelation: "Friend" })).toEqual([
      "emergencyContactName",
      "emergencyContactPhone",
    ]);
    expect(paths({ emergencyContactName: "Test Contact" })).toEqual([
      "emergencyContactPhone",
    ]);
    expect(
      paths({
        emergencyContactName: "Test Contact",
        emergencyContactPhone: "00000 00000",
      }),
    ).toEqual([]);
    expect(
      paths({
        emergencyContactName: "Test Contact",
        emergencyContactPhone: "abc",
      }),
    ).toContain("emergencyContactPhone");
  });

  it("shows the institute's own words for another type", () => {
    expect(staffTypeLabel(null, null)).toBe("—");
    expect(staffTypeLabel("driver", null)).toBe("Driver");
    expect(staffTypeLabel("other", "Gardener")).toBe("Gardener");
    expect(parseStaffType("cook")).toBe("cook");
    expect(parseStaffType("pilot")).toBeUndefined();
  });
});

it("the emergency contact is mentioned only by the record, its form and its page: no list, export or assistant", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) =>
      /emergency_?contact/i.test(readFileSync(join("src", file), "utf8")),
    );
  expect(files.sort()).toEqual([
    "app/(admin)/admin/staff/[staffId]/page.tsx",
    "app/(admin)/admin/staff/actions.ts",
    "components/staff/staff-forms.tsx",
    "lib/db/schema/staff.ts",
    "modules/staff/staff.ts",
    "modules/staff/validators.ts",
  ]);
});
