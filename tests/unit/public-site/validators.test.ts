import { describe, expect, it } from "vitest";
import {
  branchPublicSchema,
  programPublicSchema,
  updatePublicSiteSchema,
} from "@/modules/public-site/validators";

describe("public site input", () => {
  it("trims text and turns blank text into null", () => {
    const parsed = updatePublicSiteSchema.parse({
      publicIntro: "   ",
      publicAbout: "  Hello  ",
      contactApproved: false,
    });
    expect(parsed.publicIntro).toBeNull();
    expect(parsed.publicAbout).toBe("Hello");
  });

  it("refuses text longer than the limits", () => {
    expect(() =>
      updatePublicSiteSchema.parse({
        publicIntro: "x".repeat(301),
        contactApproved: false,
      }),
    ).toThrow();
    expect(() =>
      programPublicSchema.parse({ listed: true, summary: "x".repeat(1001) }),
    ).toThrow();
  });

  it("a branch cannot have contact approval without being listed", () => {
    expect(() =>
      branchPublicSchema.parse({ listed: false, contactApproved: true }),
    ).toThrow();
    expect(
      branchPublicSchema.parse({ listed: true, contactApproved: true }),
    ).toEqual({ listed: true, contactApproved: true });
  });
});
