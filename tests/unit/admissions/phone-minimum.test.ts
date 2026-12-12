import { describe, expect, it } from "vitest";
import { publicEnquirySchema } from "../../../src/modules/admissions/validators";

function phoneIssues(phone: string) {
  const result = publicEnquirySchema.safeParse({ phone });
  if (result.success) return [];
  return result.error.issues.filter((i) => i.path[0] === "phone");
}

describe("enquiry phone minimum", () => {
  it("rejects numbers too short to call, including a country code with 5 digits", () => {
    for (const bad of ["12345", "+9198019", "1234567", "+91 98019"]) {
      expect(phoneIssues(bad).length, bad).toBeGreaterThan(0);
    }
  });

  it("accepts a real-length number with or without a country code", () => {
    for (const ok of ["9000000001", "90000 00001", "+91 90000 00001"]) {
      expect(phoneIssues(ok).length, ok).toBe(0);
    }
  });
});
