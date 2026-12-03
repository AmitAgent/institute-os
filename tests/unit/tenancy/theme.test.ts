import { describe, expect, test } from "vitest";
import { brandCssVars, contrastRatio, readableTextOn } from "@/modules/tenancy";

describe("brand theme", () => {
  test("picks readable text for dark and light backgrounds", () => {
    expect(readableTextOn("#0f2347")).toBe("#ffffff");
    expect(readableTextOn("#e8a917")).toBe("#0f172a");
    expect(readableTextOn("#ffffff")).toBe("#0f172a");
    expect(readableTextOn("#000000")).toBe("#ffffff");
  });

  test("the pilot palette meets WCAG AA for header text", () => {
    const vars = brandCssVars({
      primaryColor: "#0f2347",
      accentColor: "#e8a917",
    });
    expect(
      contrastRatio("#0f2347", vars["--brand-on-primary"]),
    ).toBeGreaterThan(4.5);
    expect(contrastRatio("#e8a917", vars["--brand-on-accent"])).toBeGreaterThan(
      4.5,
    );
  });
});
