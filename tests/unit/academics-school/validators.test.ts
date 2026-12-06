import { describe, expect, it } from "vitest";
import {
  academicYearSchema,
  copySectionsSchema,
  placeEnrollmentSchema,
  removePlacementSchema,
  createClassSchema,
  createSectionSchema,
  createSubjectSchema,
  updateSectionSchema,
} from "@/modules/academics-school/validators";

const uuid = "0b8f4a0e-6c1d-4f6e-9a54-1d2f3a4b5c6d";

describe("names", () => {
  it("trims and collapses spaces so 'Class  5' and 'Class 5' are the same name", () => {
    const parsed = createClassSchema.parse({
      branchProgramId: uuid,
      name: "  Class    5  ",
    });
    expect(parsed.name).toBe("Class 5");
  });
  it("rejects blank and over-long names with a readable message", () => {
    const blank = createSubjectSchema.safeParse({
      branchProgramId: uuid,
      name: "   ",
    });
    expect(blank.success).toBe(false);
    expect(blank.error?.issues[0]?.message).toBe("Enter a name.");
    const long = updateSectionSchema.safeParse({ name: "x".repeat(51) });
    expect(long.error?.issues[0]?.message).toBe("Use at most 50 characters.");
    expect(
      updateSectionSchema.safeParse({ name: "x".repeat(50) }).success,
    ).toBe(true);
  });
});

describe("ids", () => {
  it("refuses anything that is not a uuid before it reaches the database", () => {
    expect(
      createSectionSchema.safeParse({
        classId: "1",
        academicYearId: uuid,
        name: "A",
      }).success,
    ).toBe(false);
  });
  it("does not let a caller supply a tenant, branch or pair for a section", () => {
    const parsed = createSectionSchema.parse({
      classId: uuid,
      academicYearId: uuid,
      name: "A",
      tenantId: uuid,
      branchId: uuid,
      branchProgramId: uuid,
    });
    expect(Object.keys(parsed).sort()).toEqual([
      "academicYearId",
      "classId",
      "name",
    ]);
  });
});

describe("sort order", () => {
  it("is optional, a whole number, and bounded like the database", () => {
    const base = { branchProgramId: uuid, name: "Class 1" };
    expect(createClassSchema.safeParse(base).success).toBe(true);
    expect(createClassSchema.safeParse({ ...base, sortOrder: 0 }).success).toBe(
      true,
    );
    expect(
      createClassSchema.safeParse({ ...base, sortOrder: 1000 }).success,
    ).toBe(true);
    for (const bad of [-1, 1001, 1.5, Number.NaN]) {
      expect(
        createClassSchema.safeParse({ ...base, sortOrder: bad }).success,
        String(bad),
      ).toBe(false);
    }
  });
});

describe("academic year dates", () => {
  const ok = { name: "2026-27", startsOn: "2026-04-01", endsOn: "2027-03-31" };
  it("accepts a normal April to March year", () => {
    expect(academicYearSchema.parse(ok)).toEqual(ok);
  });
  it("rejects an end that is not after the start", () => {
    for (const endsOn of ["2026-04-01", "2026-03-31"]) {
      const result = academicYearSchema.safeParse({ ...ok, endsOn });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(
        "The end date must be after the start date.",
      );
    }
  });
  it("rejects a year longer than 400 days (usually a typing mistake)", () => {
    expect(
      academicYearSchema.safeParse({ ...ok, endsOn: "2027-05-06" }).success,
    ).toBe(true); // 400 days
    const tooLong = academicYearSchema.safeParse({
      ...ok,
      endsOn: "2027-05-07",
    });
    expect(tooLong.success).toBe(false);
    expect(tooLong.error?.issues[0]?.message).toMatch(/at most 400 days/);
    expect(
      academicYearSchema.safeParse({ ...ok, endsOn: "2072-03-31" }).success,
    ).toBe(false);
  });
  it("rejects dates that do not exist and dates before 2000", () => {
    expect(
      academicYearSchema.safeParse({ ...ok, startsOn: "2026-02-30" }).success,
    ).toBe(false);
    const early = academicYearSchema.safeParse({
      ...ok,
      startsOn: "1999-04-01",
      endsOn: "2000-03-31",
    });
    expect(early.success).toBe(false);
    expect(early.error?.issues[0]?.message).toBe(
      "Use a start date in 2000 or later.",
    );
  });
});

describe("placement input (Phase 12B)", () => {
  const base = { enrollmentId: uuid, sectionId: uuid };
  it("takes only an enrollment and a section: the class, year and branch are not input", () => {
    const parsed = placeEnrollmentSchema.parse({
      ...base,
      classId: uuid,
      academicYearId: uuid,
      tenantId: uuid,
    });
    expect(Object.keys(parsed).sort()).toEqual(["enrollmentId", "sectionId"]);
  });
  it("treats an empty reason as none and trims a real one", () => {
    expect(
      placeEnrollmentSchema.parse({ ...base, reason: "   " }).reason,
    ).toBeUndefined();
    expect(placeEnrollmentSchema.parse({ ...base }).reason).toBeUndefined();
    expect(
      placeEnrollmentSchema.parse({ ...base, reason: "  New admission " })
        .reason,
    ).toBe("New admission");
  });
  it("rejects a reason that is too short, too long or holds control characters", () => {
    for (const reason of ["no", "x".repeat(201), "bad\u0007reason"]) {
      expect(
        placeEnrollmentSchema.safeParse({ ...base, reason }).success,
        reason,
      ).toBe(false);
    }
  });
  it("rejects ids that are not ids", () => {
    expect(
      placeEnrollmentSchema.safeParse({ ...base, sectionId: "A" }).success,
    ).toBe(false);
    expect(
      placeEnrollmentSchema.safeParse({ enrollmentId: uuid }).success,
    ).toBe(false);
  });
  it("removing needs a real reason", () => {
    const input = { enrollmentId: uuid, academicYearId: uuid };
    expect(removePlacementSchema.safeParse(input).success).toBe(false);
    expect(
      removePlacementSchema.safeParse({ ...input, reason: "" }).success,
    ).toBe(false);
    expect(
      removePlacementSchema.safeParse({ ...input, reason: "Wrong child" })
        .success,
    ).toBe(true);
  });
  it("copying names two years and may name one program", () => {
    expect(
      copySectionsSchema.safeParse({ fromYearId: uuid, toYearId: uuid })
        .success,
    ).toBe(true);
    expect(
      copySectionsSchema.safeParse({
        fromYearId: uuid,
        toYearId: uuid,
        branchProgramId: "x",
      }).success,
    ).toBe(false);
    expect(copySectionsSchema.safeParse({ fromYearId: uuid }).success).toBe(
      false,
    );
  });
});
