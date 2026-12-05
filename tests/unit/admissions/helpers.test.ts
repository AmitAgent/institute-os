import { describe, expect, it } from "vitest";
import { buildConsentNotice } from "@/modules/admissions/consent";
import { parsePage } from "@/modules/admissions/format";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { publicEnquirySchema } from "@/modules/admissions/validators";
import {
  clientAddressFromHeaders,
  hashForBucket,
  normalisePhoneForBucket,
} from "@/modules/admissions/visitor";

const headers = (h: Record<string, string>) => ({
  get: (name: string) => h[name.toLowerCase()] ?? null,
});

describe("clientAddressFromHeaders", () => {
  it("trusts only the right-most forwarded address (the one our proxy added)", () => {
    expect(
      clientAddressFromHeaders(
        headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.5" }),
      ),
    ).toBe("203.0.113.5");
  });
  it("falls back to x-real-ip, and accepts IPv6", () => {
    expect(
      clientAddressFromHeaders(headers({ "x-real-ip": "2001:DB8::1" })),
    ).toBe("2001:db8::1");
  });
  it.each([
    [{}],
    [{ "x-forwarded-for": "not an address" }],
    [{ "x-forwarded-for": "a".repeat(80) }],
    [{ "x-forwarded-for": "1.2.3.4, <script>" }],
  ])("returns null for nothing usable (%j)", (h) => {
    expect(clientAddressFromHeaders(headers(h))).toBeNull();
  });
});

describe("bucket hashing", () => {
  it("is stable, keyed and scoped to a purpose", () => {
    const a = hashForBucket("k1", "address", "1.2.3.4");
    expect(a).toBe(hashForBucket("k1", "address", "1.2.3.4"));
    expect(a).not.toBe(hashForBucket("k2", "address", "1.2.3.4"));
    expect(a).not.toBe(hashForBucket("k1", "phone", "1.2.3.4"));
    expect(a).not.toContain("1.2.3.4");
    expect(a).toMatch(/^[0-9a-f]{40}$/);
  });
  it("treats different ways of writing one phone number alike", () => {
    for (const v of ["+91 98765-43210", "(98765) 43210", "9876543210"]) {
      expect(normalisePhoneForBucket(v)).toBe("9876543210");
    }
  });
});

describe("safeErrorSummary", () => {
  it("keeps the kind and code but none of the parameters", () => {
    const error = Object.assign(new Error("Failed query: insert ..."), {
      params: ["Asha", "98765 43210", "private message"],
      cause: { code: "23505", detail: "Key (phone)=(98765 43210)" },
    });
    const summary = safeErrorSummary(error);
    expect(summary).toEqual({ name: "Error", code: "23505" });
    expect(JSON.stringify(summary)).not.toMatch(/Asha|98765|private/);
  });
  it("copes with non-errors", () => {
    expect(safeErrorSummary("boom")).toEqual({
      name: "UnknownError",
      code: null,
    });
  });
});

describe("consent wording and paging", () => {
  it("names the institute, and caps an absurd name", () => {
    expect(buildConsentNotice("Sunrise Institute")).toContain(
      "Sunrise Institute",
    );
    expect(buildConsentNotice("x".repeat(5000)).length).toBeLessThan(1000);
    expect(buildConsentNotice("  ")).toContain("the institute");
    expect(buildConsentNotice("A")).not.toContain("{institute}");
  });
  it("reads a page number safely", () => {
    expect(parsePage("3")).toBe(3);
    for (const v of [undefined, "", "0", "-2", "abc", "1.5", "999999"]) {
      expect(parsePage(v)).toBe(1);
    }
  });
});

describe("publicEnquirySchema", () => {
  const ok = {
    childName: "A",
    guardianName: "B",
    phone: "98765 43210",
    consent: true,
  };
  it("accepts a minimal enquiry and nulls empty optional fields", () => {
    const r = publicEnquirySchema.parse(ok);
    expect(r).toMatchObject({
      message: null,
      programCode: null,
      branchCode: null,
    });
  });
  it("lowercases codes and requires consent to be exactly true", () => {
    expect(
      publicEnquirySchema.parse({ ...ok, branchCode: " North " }).branchCode,
    ).toBe("north");
    expect(
      publicEnquirySchema.safeParse({ ...ok, consent: "on" }).success,
    ).toBe(false);
  });
});
