import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PublicHome } from "@/components/shared/public-home";
import { WEBSITE_TEMPLATES } from "@/lib/db/schema";
import type { PublicSite } from "@/modules/public-site/types";
import { parseTenantRecord } from "@/modules/tenancy/validators";
import { record } from "./tenancy/fixtures";

afterEach(() => cleanup());

const address = {
  line: null,
  city: "Testville",
  state: null,
  postalCode: null,
};
const site: PublicSite = {
  intro: "A short introduction.",
  about: "Only for the About page.",
  contact: { phone: "+91 00000 00000", email: null, address },
  programs: [
    {
      code: "school",
      name: "School",
      academicModel: "school",
      summary: "Classes 1 to 10.",
      branches: [],
    },
  ],
  branches: [
    {
      code: "north",
      name: "North",
      address,
      phone: null,
      email: null,
      programs: [],
    },
  ],
};
const photos = [1, 2, 3].map((n) => ({
  src: `/branding/photos/${n}.jpg`,
  description: `Photo ${n}`,
}));
const announcements = [
  { title: "Holiday", body: "Closed on Monday.", publishedAt: new Date(0) },
];

function show(websiteTemplate: string, full: boolean) {
  const parsed = parseTenantRecord(
    record({ branding: { ...record().branding!, websiteTemplate } }),
  );
  if (parsed.kind !== "ok") throw new Error("fixture must be valid");
  const { container } = render(
    full ? (
      <PublicHome
        tenant={parsed.config}
        site={site}
        photos={photos}
        announcements={announcements}
      />
    ) : (
      <PublicHome
        tenant={parsed.config}
        site={{
          ...site,
          intro: null,
          contact: null,
          programs: [],
          branches: [],
        }}
      />
    ),
  );
  const found = {
    // The logo is decoration when a photo takes its place, so it is not compared.
    words: [
      ...new Set(
        [...container.querySelectorAll("h1,h2,h3,p,dt,dd,a,figcaption")].map(
          (e) => e.textContent,
        ),
      ),
    ].sort(),
    links: [
      ...new Set(
        [...container.querySelectorAll("a")].map((a) => a.getAttribute("href")),
      ),
    ].sort(),
    photos: [...container.querySelectorAll('img[src^="/branding/photos"]')]
      .map((i) => i.getAttribute("alt"))
      .sort(),
    headings: container.querySelectorAll("h1").length,
    order: [...container.querySelectorAll("h2")].map((e) => e.textContent),
  };
  cleanup();
  return found;
}

describe("website templates (Phase 82)", () => {
  it.each([true, false])(
    "all show the same words, links and photos (full: %s)",
    (full) => {
      const [first, ...rest] = WEBSITE_TEMPLATES.map((t) => {
        const { order: _, ...same } = show(t, full);
        void _;
        return same;
      });
      expect(first!.headings).toBe(1);
      expect(first!.photos).toHaveLength(full ? 3 : 0);
      for (const other of rest) expect(other).toEqual(first);
    },
  );

  it("each has its own order", () => {
    const orders = WEBSITE_TEMPLATES.map((t) => show(t, true).order.join());
    expect(new Set(orders).size).toBe(3);
  });

  // Without a campus photo: the logo on the institute's main colour, or nothing. Never a stand-in for the photo.
  it.each(["coaching", "modern"])(
    "%s without a photo shows the logo on the main colour, or no picture at all",
    (websiteTemplate) => {
      const hero = (logoPath: string | null) => {
        const parsed = parseTenantRecord(
          record({
            branding: { ...record().branding!, websiteTemplate, logoPath },
          }),
        );
        if (parsed.kind !== "ok") throw new Error("fixture must be valid");
        const { container } = render(
          <PublicHome tenant={parsed.config} site={site} />,
        );
        return container.querySelector("section")!;
      };
      const withLogo = hero("/tenants/test/logo.png");
      const images = [...withLogo.querySelectorAll("img")];
      expect(images.map((i) => i.getAttribute("src"))).toEqual([
        "/tenants/test/logo.png",
      ]);
      expect(images[0]!.closest(".bg-brand")).not.toBeNull();
      expect(images[0]!.closest(".bg-surface")).toBeNull();
      expect(withLogo.outerHTML).not.toContain("gradient");
      cleanup();

      const without = hero(null);
      expect(without.querySelectorAll("img")).toHaveLength(0);
      // No empty box is left where the picture would be.
      expect(
        [...without.querySelectorAll("div")].filter((d) => !d.textContent),
      ).toHaveLength(0);
    },
  );

  it("an unknown template is a broken record, and none means today's look", () => {
    const with_ = (websiteTemplate?: string) =>
      parseTenantRecord(
        record({ branding: { ...record().branding!, websiteTemplate } }),
      );
    expect(with_("fancy").kind).toBe("invalid");
    const none = with_();
    expect(none.kind === "ok" && none.config.branding.websiteTemplate).toBe(
      "school",
    );
  });
});
