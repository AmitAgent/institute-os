import { describe, expect, it } from "vitest";
import { nameKey, phoneKey } from "@/modules/students/guardians";

describe("guardian duplicate matching", () => {
  it("treats different ways of writing one phone number alike", () => {
    for (const value of [
      "9876543210",
      "98765 43210",
      "+91 98765-43210",
      "098765 43210",
      "(+91) 9876543210",
    ]) {
      expect(phoneKey(value)).toBe("9876543210");
    }
  });

  it("keeps different numbers apart", () => {
    expect(phoneKey("9876543210")).not.toBe(phoneKey("9876543211"));
  });

  it("ignores case and extra spaces in names but not different names", () => {
    expect(nameKey("  Sandeep   KUMAR ")).toBe(nameKey("sandeep kumar"));
    expect(nameKey("Sandeep Kumar")).not.toBe(nameKey("Sandeep Kumari"));
  });
});
