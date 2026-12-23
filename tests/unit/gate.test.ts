import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { tenDigitPhone } from "@/modules/operations/gate";

describe("Phase 77: gate phone numbers", () => {
  it("keeps the last 10 digits of an Indian mobile number and refuses anything else", () => {
    expect(tenDigitPhone("+91 98765 43210")).toBe("9876543210");
    expect(tenDigitPhone("098765-43210")).toBe("9876543210");
    expect(tenDigitPhone("12345")).toBeNull();
    expect(tenDigitPhone("0123456789")).toBeNull();
  });
});
