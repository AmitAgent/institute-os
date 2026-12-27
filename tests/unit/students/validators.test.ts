import { describe, expect, it } from "vitest";
import {
  guardianInputSchema,
  linkDetailsSchema,
  parseSearch,
  revokeReasonSchema,
  studentInputSchema,
  verificationMethodSchema,
} from "@/modules/students/validators";
import { linkGrantsAccess } from "@/modules/students/access";
import { linkDetailsFromForm } from "@/modules/students/form-data";

describe("student input", () => {
  it("trims the name and turns an empty date of birth into null", () => {
    expect(
      studentInputSchema.parse({ fullName: "  Asha  ", dateOfBirth: " " }),
    ).toEqual({
      fullName: "Asha",
      dateOfBirth: null,
    });
  });
  it("accepts a real past date and refuses impossible, future and too-old ones", () => {
    expect(
      studentInputSchema.parse({ fullName: "A", dateOfBirth: "2014-06-30" })
        .dateOfBirth,
    ).toBe("2014-06-30");
    for (const bad of [
      "2014-02-30",
      "2014-13-01",
      "14-06-30",
      "1989-12-31",
      "2999-01-01",
      "x",
    ]) {
      expect(
        studentInputSchema.safeParse({ fullName: "A", dateOfBirth: bad })
          .success,
      ).toBe(false);
    }
  });
  it("refuses an empty, over-long or control-character name", () => {
    for (const bad of ["", "   ", "a".repeat(101), "bad\u0000name"]) {
      expect(studentInputSchema.safeParse({ fullName: bad }).success).toBe(
        false,
      );
    }
  });
});

describe("guardian input", () => {
  it("accepts usual phone formats and refuses letters and short numbers", () => {
    for (const ok of ["90000 12345", "+91 90000-12345", "(0177) 2345678"]) {
      expect(
        guardianInputSchema.safeParse({ fullName: "G", phone: ok }).success,
      ).toBe(true);
    }
    for (const bad of ["", "abc", "12345", "9".repeat(16)]) {
      expect(
        guardianInputSchema.safeParse({ fullName: "G", phone: bad }).success,
      ).toBe(false);
    }
  });
});

describe("link details", () => {
  it("defaults to no consent, no main contact and no areas", () => {
    expect(linkDetailsSchema.parse({ relationshipType: "father" })).toEqual({
      relationshipType: "father",
      isPrimaryContact: false,
      mayReceiveMessages: false,
      mayAppearInPromos: false,
      permittedAccess: [],
    });
  });
  it("keeps areas in a fixed order, drops repeats, and refuses unknown ones", () => {
    expect(
      linkDetailsSchema.parse({
        relationshipType: "mother",
        permittedAccess: ["fees", "attendance", "fees"],
      }).permittedAccess,
    ).toEqual(["attendance", "fees"]);
    expect(
      linkDetailsSchema.safeParse({
        relationshipType: "mother",
        permittedAccess: ["payroll"],
      }).success,
    ).toBe(false);
    expect(
      linkDetailsSchema.safeParse({ relationshipType: "friend" }).success,
    ).toBe(false);
    expect(linkDetailsSchema.safeParse({}).success).toBe(false);
  });
  it("reads a form: absent checkboxes mean no", () => {
    const form = new FormData();
    form.set("relationshipType", "mother");
    form.append("permittedAccess", "fees");
    form.set("isPrimaryContact", "on");
    expect(linkDetailsSchema.parse(linkDetailsFromForm(form))).toEqual({
      relationshipType: "mother",
      isPrimaryContact: true,
      mayReceiveMessages: false,
      mayAppearInPromos: false,
      permittedAccess: ["fees"],
    });
  });
});

describe("verification and revocation input", () => {
  it("accepts only the listed methods", () => {
    expect(verificationMethodSchema.safeParse("in_person").success).toBe(true);
    expect(verificationMethodSchema.safeParse("trust_me").success).toBe(false);
  });
  it("needs a short real reason", () => {
    expect(revokeReasonSchema.parse("  Custody changed ")).toBe(
      "Custody changed",
    );
    for (const bad of ["", "  ", "ab", "x".repeat(201)]) {
      expect(revokeReasonSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("search and the access rule", () => {
  it("ignores empty or odd searches", () => {
    expect(parseSearch(undefined)).toBeNull();
    expect(parseSearch("  ")).toBeNull();
    expect(parseSearch("a\u0000b")).toBeNull();
    expect(parseSearch(" Asha ")).toBe("Asha");
  });
  it("grants access only when verified and active", () => {
    expect(
      linkGrantsAccess({
        verificationStatus: "verified",
        accessStatus: "active",
      }),
    ).toBe(true);
    for (const [v, a] of [
      ["unverified", "active"],
      ["verified", "revoked"],
      ["unverified", "revoked"],
    ] as const) {
      expect(linkGrantsAccess({ verificationStatus: v, accessStatus: a })).toBe(
        false,
      );
    }
  });
});
