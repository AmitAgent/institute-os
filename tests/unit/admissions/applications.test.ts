import { describe, expect, it } from "vitest";
import { normaliseName } from "@/modules/admissions/application-duplicates";
import {
  applicationStatusOptions,
  outstandingDocuments,
} from "@/modules/admissions/application-format";
import {
  documentChangeSchema,
  newApplicationSchema,
} from "@/modules/admissions/application-validators";
import { formatAdmissionNumber } from "@/modules/students/admission-number";
import { ENROLLMENT_TRANSITIONS } from "@/modules/students/constants";
import { nextStatusesOf } from "@/modules/students/enrollments";

const valid = {
  applicantName: "  Asha Kumari ",
  dateOfBirth: "2014-06-30",
  guardianName: "Meera Kumari",
  guardianPhone: "90000 12345",
};

describe("application input", () => {
  it("trims names, and turns an empty date or branch into null", () => {
    const data = newApplicationSchema.parse({
      ...valid,
      dateOfBirth: "",
      branchId: "",
    });
    expect(data.applicantName).toBe("Asha Kumari");
    expect(data.dateOfBirth).toBeNull();
    expect(data.branchId).toBeNull();
  });

  it("rejects a missing name, a bad phone number, a future date and a branch that is not an id", () => {
    expect(() =>
      newApplicationSchema.parse({ ...valid, applicantName: " " }),
    ).toThrow();
    expect(() =>
      newApplicationSchema.parse({ ...valid, guardianPhone: "abc" }),
    ).toThrow();
    expect(() =>
      newApplicationSchema.parse({ ...valid, dateOfBirth: "2999-01-01" }),
    ).toThrow();
    expect(() =>
      newApplicationSchema.parse({ ...valid, branchId: "north" }),
    ).toThrow();
  });

  it("accepts only known document types and statuses", () => {
    expect(
      documentChangeSchema.parse({
        documentType: "address_proof",
        status: "waived",
      }),
    ).toBeTruthy();
    expect(() =>
      documentChangeSchema.parse({
        documentType: "passport",
        status: "waived",
      }),
    ).toThrow();
    expect(() =>
      documentChangeSchema.parse({
        documentType: "address_proof",
        status: "lost",
      }),
    ).toThrow();
  });
});

describe("admission numbers and names", () => {
  it("formats the sequence as ADM- plus five digits, and keeps growing past five", () => {
    expect(formatAdmissionNumber(1)).toBe("ADM-00001");
    expect(formatAdmissionNumber(42)).toBe("ADM-00042");
    expect(formatAdmissionNumber(123456)).toBe("ADM-123456");
  });

  it("compares names ignoring case and extra spaces", () => {
    expect(normaliseName("  Asha   KUMARI ")).toBe("asha kumari");
  });
});

describe("enrollment status rules", () => {
  it("allows withdraw or complete from active, and reopening from either", () => {
    expect(nextStatusesOf("active")).toEqual(["withdrawn", "completed"]);
    expect(nextStatusesOf("withdrawn")).toEqual(["active"]);
    expect(nextStatusesOf("completed")).toEqual(["active"]);
    expect(nextStatusesOf("unknown")).toEqual([]);
    expect(Object.keys(ENROLLMENT_TRANSITIONS).sort()).toEqual([
      "active",
      "completed",
      "withdrawn",
    ]);
  });
});

describe("display helpers", () => {
  it("labels every application status", () => {
    expect(applicationStatusOptions.map((o) => o.value)).toEqual([
      "in_progress",
      "pending_approval",
      "approved",
      "enrolled",
      "rejected",
      "withdrawn",
    ]);
    expect(applicationStatusOptions.every((o) => o.label.length > 0)).toBe(
      true,
    );
  });

  it("counts checklist items that are neither verified nor waived", () => {
    expect(
      outstandingDocuments([
        { status: "pending" },
        { status: "received" },
        { status: "verified" },
        { status: "waived" },
      ]),
    ).toBe(2);
  });
});
