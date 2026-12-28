import { expect, it } from "vitest";
import { phoneSearchDigits } from "@/modules/students/student-list";

it("reads a search as a phone only when it can be one, however it is typed", () => {
  for (const typed of [
    "9876543210",
    "98765 43210",
    "+91 98765-43210",
    "919876543210",
    "098765 43210",
  ])
    expect(phoneSearchDigits(typed), typed).toBe("9876543210");
  expect(phoneSearchDigits("+91 98765")).toBe("98765");
  expect(phoneSearchDigits("3210")).toBe("3210");
  for (const typed of ["321", "Asha", "ADM-0042", "2024/117", "+", null])
    expect(phoneSearchDigits(typed), String(typed)).toBeNull();
});
