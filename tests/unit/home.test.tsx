import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { PublicHome } from "@/components/shared/public-home";
import type { PublicSite } from "@/modules/public-site/types";
import { BETA, record } from "./tenancy/fixtures";
import { parseTenantRecord } from "@/modules/tenancy/validators";

afterEach(() => cleanup());

function tenantFrom(r: ReturnType<typeof record>) {
  const parsed = parseTenantRecord(r);
  if (parsed.kind !== "ok") throw new Error("fixture must be valid");
  return parsed.config;
}

const NOTHING: PublicSite = {
  intro: null,
  about: null,
  contact: null,
  programs: [],
  branches: [],
};

const emptyAddress = { line: null, city: null, state: null, postalCode: null };

test("public home shows the tenant's own name, tagline and brand", () => {
  render(<PublicHome tenant={tenantFrom(BETA)} site={NOTHING} />);
  expect(
    screen.getByRole("heading", { level: 1, name: "Beta Test Institute" }),
  ).toBeTruthy();
  expect(screen.getByText("Beta tagline")).toBeTruthy();
  expect(screen.getByText("Beta Brand")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Admissions" })).toBeTruthy();
});

test("with nothing published, the home page shows no programs, branches or contact sections", () => {
  render(<PublicHome tenant={tenantFrom(record())} site={NOTHING} />);
  expect(screen.queryByRole("heading", { name: "Programs" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Branches" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Contact" })).toBeNull();
});

test("contact details stored in settings are NOT shown unless the public content carries them", () => {
  const withContact = record({
    settings: {
      ...record().settings!,
      contactPhone: "+91 00000 00000",
      contactEmail: "private@example.test",
      city: "Testville",
    },
  });
  // Stored but not approved: the public site object has no contact, so nothing may render.
  render(<PublicHome tenant={tenantFrom(withContact)} site={NOTHING} />);
  expect(screen.queryByText("+91 00000 00000")).toBeNull();
  expect(screen.queryByText("private@example.test")).toBeNull();
  expect(screen.queryByText(/Testville/)).toBeNull();
});

test("approved contact appears, and blanks are never shown", () => {
  render(
    <PublicHome
      tenant={tenantFrom(record())}
      site={{
        ...NOTHING,
        contact: {
          phone: "+91 00000 00000",
          email: null,
          address: emptyAddress,
        },
      }}
    />,
  );
  expect(screen.getByRole("heading", { name: "Contact" })).toBeTruthy();
  expect(screen.getByText("+91 00000 00000")).toBeTruthy();
  expect(screen.queryByText("Email:")).toBeNull();
  expect(screen.queryByText("Address:")).toBeNull();
});

test("published intro, programs and branches appear with links by code", () => {
  render(
    <PublicHome
      tenant={tenantFrom(record())}
      site={{
        ...NOTHING,
        intro: "A short introduction.",
        programs: [
          {
            code: "school",
            name: "School",
            academicModel: "school",
            summary: "Classes 1 to 10.",
            branches: [{ code: "north", name: "North" }],
          },
        ],
        branches: [
          {
            code: "north",
            name: "North",
            address: { ...emptyAddress, city: "Testville" },
            phone: null,
            email: null,
            programs: [{ code: "school", name: "School" }],
          },
        ],
      }}
    />,
  );
  expect(screen.getByText("A short introduction.")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "School" }).getAttribute("href"),
  ).toBe("/programs/school");
  expect(screen.getByRole("link", { name: "North" }).getAttribute("href")).toBe(
    "/branches/north",
  );
  expect(screen.getByText("Testville")).toBeTruthy();
});
