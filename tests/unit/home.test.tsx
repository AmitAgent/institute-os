import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { PublicHome } from "@/components/shared/public-home";
import { BETA, record } from "./tenancy/fixtures";
import { parseTenantRecord } from "@/modules/tenancy/validators";

afterEach(() => cleanup());

function tenantFrom(r: ReturnType<typeof record>) {
  const parsed = parseTenantRecord(r);
  if (parsed.kind !== "ok") throw new Error("fixture must be valid");
  return parsed.config;
}

test("public home shows the tenant's own name, tagline and brand", () => {
  render(<PublicHome tenant={tenantFrom(BETA)} />);
  expect(
    screen.getByRole("heading", { level: 1, name: "Beta Test Institute" }),
  ).toBeTruthy();
  expect(screen.getByText("Beta tagline")).toBeTruthy();
  expect(screen.getByText("Beta Brand")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Admissions" })).toBeTruthy();
});

test("contact card appears only when contact details exist, and never shows blanks", () => {
  const { rerender } = render(<PublicHome tenant={tenantFrom(record())} />);
  expect(screen.queryByRole("heading", { name: "Contact" })).toBeNull();

  const withContact = record({
    settings: {
      ...record().settings!,
      contactPhone: "+91 00000 00000",
      city: "Testville",
    },
  });
  rerender(<PublicHome tenant={tenantFrom(withContact)} />);
  expect(screen.getByRole("heading", { name: "Contact" })).toBeTruthy();
  expect(screen.getByText("+91 00000 00000")).toBeTruthy();
  expect(screen.queryByText("Email:")).toBeNull();
});
