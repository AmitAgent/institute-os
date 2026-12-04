import { describe, expect, it } from "vitest";
import {
  branchProgramSchema,
  createBranchSchema,
  createProgramSchema,
  idSchema,
  updateBranchSchema,
  updateProgramSchema,
} from "@/modules/organisation/validators";

describe("branch and program codes", () => {
  it("are trimmed and lower-cased", () => {
    const parsed = createBranchSchema.parse({
      code: "  North-Campus ",
      name: "North",
    });
    expect(parsed.code).toBe("north-campus");
  });

  it.each(["", "-a", "a-", "a--b", "a b", "a_b", "Ünï", "a".repeat(33), "a/b"])(
    "rejects %j",
    (code) => {
      expect(createBranchSchema.safeParse({ code, name: "X" }).success).toBe(
        false,
      );
    },
  );

  it.each(["a", "branch-a", "b2", "north-campus-2", "a".repeat(32)])(
    "accepts %j",
    (code) => {
      expect(createBranchSchema.safeParse({ code, name: "X" }).success).toBe(
        true,
      );
    },
  );
});

describe("branch fields", () => {
  const base = { code: "ok", name: "Branch" };

  it("turns empty optional text into null and trims the rest", () => {
    const parsed = createBranchSchema.parse({
      ...base,
      city: "  ",
      state: "",
      addressLine: "  1 Main Road ",
    });
    expect(parsed.city).toBeNull();
    expect(parsed.state).toBeNull();
    expect(parsed.addressLine).toBe("1 Main Road");
    expect(parsed.contactEmail).toBeNull();
  });

  it("requires a real name", () => {
    expect(createBranchSchema.safeParse({ ...base, name: "  " }).success).toBe(
      false,
    );
    expect(
      createBranchSchema.safeParse({ ...base, name: "x".repeat(101) }).success,
    ).toBe(false);
  });

  it("checks email, phone and postal code only when given", () => {
    const ok = (extra: object) =>
      createBranchSchema.safeParse({ ...base, ...extra }).success;
    expect(ok({ contactEmail: "a@example.in" })).toBe(true);
    expect(ok({ contactEmail: "nope" })).toBe(false);
    expect(ok({ contactPhone: "+91 98765-43210" })).toBe(true);
    expect(ok({ contactPhone: "call me maybe" })).toBe(false);
    expect(ok({ postalCode: "125033" })).toBe(true);
    expect(ok({ postalCode: "<script>" })).toBe(false);
  });

  it("does not accept a code on update: the code is fixed at creation", () => {
    const parsed = updateBranchSchema.parse({ name: "New", code: "other" });
    expect(parsed).not.toHaveProperty("code");
  });
});

describe("programs", () => {
  it("needs a known academic model", () => {
    const make = (academicModel: unknown) =>
      createProgramSchema.safeParse({
        code: "school",
        name: "School",
        academicModel,
      });
    expect(make("school").success).toBe(true);
    expect(make("coaching").success).toBe(true);
    expect(make("university").success).toBe(false);
    expect(make(undefined).success).toBe(false);
    expect(make("").success).toBe(false);
  });

  it("does not accept a code or academic model on update", () => {
    const parsed = updateProgramSchema.parse({
      name: "Renamed",
      code: "x",
      academicModel: "school",
    });
    expect(parsed).not.toHaveProperty("code");
    expect(parsed).not.toHaveProperty("academicModel");
  });

  it("limits the description", () => {
    expect(
      updateProgramSchema.safeParse({ name: "X", description: "x".repeat(501) })
        .success,
    ).toBe(false);
  });
});

describe("ids", () => {
  it("accepts only uuids", () => {
    expect(idSchema.safeParse("not-a-uuid").success).toBe(false);
    expect(idSchema.safeParse("1 OR 1=1").success).toBe(false);
    expect(
      idSchema.safeParse("3f2b1c0e-8a4d-4e6b-9c1a-2d5e7f8a9b0c").success,
    ).toBe(true);
    expect(
      branchProgramSchema.safeParse({ branchId: "x", programId: "y" }).success,
    ).toBe(false);
  });
});
