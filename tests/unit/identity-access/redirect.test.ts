import { describe, expect, it } from "vitest";
import { safeNextPath, signInUrl } from "@/modules/identity-access/redirect";

describe("safeNextPath", () => {
  it("keeps ordinary same-site paths", () => {
    expect(safeNextPath("/admin/fees?month=4")).toBe("/admin/fees?month=4");
    expect(safeNextPath("/parent")).toBe("/parent");
  });

  it.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
    "admin",
    "/admin\r\nSet-Cookie: x=1",
    "/sign-in",
    "/sign-in?next=/admin",
    "/reset-password?token=abc",
    "/api/auth/sign-out",
    "",
    "/" + "a".repeat(600),
  ])("falls back for %j", (value) => {
    expect(safeNextPath(value)).toBe("/admin");
  });

  it("falls back when missing", () => {
    expect(safeNextPath(undefined)).toBe("/admin");
    expect(safeNextPath(null, "/parent")).toBe("/parent");
  });
});

describe("signInUrl", () => {
  it("encodes the return path", () => {
    expect(signInUrl("/admin/fees?m=4")).toBe(
      "/sign-in?next=%2Fadmin%2Ffees%3Fm%3D4",
    );
  });
  it("omits an unsafe return path", () => {
    expect(signInUrl("//evil.example")).toBe("/sign-in");
    expect(signInUrl()).toBe("/sign-in");
  });
});
