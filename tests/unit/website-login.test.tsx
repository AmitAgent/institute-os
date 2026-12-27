import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PortalHomeProvider } from "@/components/public/login";
import { AppShell } from "@/components/shared/app-shell";
import { PublicHome } from "@/components/shared/public-home";
import { WEBSITE_TEMPLATES } from "@/lib/db/schema";
import { parseTenantRecord } from "@/modules/tenancy/validators";
import { record } from "./tenancy/fixtures";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
afterEach(() => cleanup());

const site = {
  intro: null,
  about: null,
  contact: null,
  programs: [],
  branches: [],
};

/** The whole first page. Without `portal` it is rendered as super admin's preview renders it: no provider at all. */
function show(websiteTemplate: string, portal?: string | null) {
  const parsed = parseTenantRecord(
    record({ branding: { ...record().branding!, websiteTemplate } }),
  );
  if (parsed.kind !== "ok") throw new Error("fixture must be valid");
  const page = (
    <AppShell role="public" tenant={parsed.config}>
      <PublicHome tenant={parsed.config} site={site} />
    </AppShell>
  );
  render(
    portal === undefined ? (
      page
    ) : (
      <PortalHomeProvider href={portal}>{page}</PortalHomeProvider>
    ),
  );
}
const link = (place: "banner" | "main" | "contentinfo", name: string) =>
  within(screen.getByRole(place)).getByRole("link", { name });

describe.each(WEBSITE_TEMPLATES)("the %s website template", (template) => {
  it.each([undefined, null])(
    "links to this institute's own sign-in page three times (%s)",
    (portal) => {
      show(template, portal);
      for (const [place, name] of [
        ["banner", "Login / लॉगिन"],
        ["main", "Parent / Student / Staff login"],
        ["contentinfo", "Login"],
      ] as const)
        // A path, never a full address: it stays on the host the visitor is on.
        expect(link(place, name).getAttribute("href")).toBe("/sign-in");
      expect(screen.queryByText("Open my portal")).toBeNull();
    },
  );

  it("keeps the header button out of any menu and never hides it on phones", () => {
    show(template);
    let el: HTMLElement | null = link("banner", "Login / लॉगिन");
    for (; el && el.tagName !== "HEADER"; el = el.parentElement) {
      expect(el.className).not.toMatch(/(^|\s)(hidden|sr-only)(\s|$)/);
      expect(["DETAILS", "NAV"]).not.toContain(el.tagName);
    }
  });

  it("offers a signed-in member their own portal instead", () => {
    show(template, "/parent");
    for (const place of ["banner", "main", "contentinfo"] as const)
      expect(link(place, "Open my portal").getAttribute("href")).toBe(
        "/parent",
      );
    expect(screen.queryByRole("link", { name: /login/i })).toBeNull();
  });
});
