import { expect, test } from "vitest";
import { navForRole, sectionLabel } from "@/lib/navigation";

test("each role gets its own navigation", () => {
  const labels = (r: Parameters<typeof navForRole>[0]) =>
    navForRole(r).map((i) => i.label);
  expect(labels("admin")).toContain("Students");
  expect(labels("parent")).not.toContain("Students");
  expect(labels("student")).toContain("Timetable");
  expect(labels("parent")).not.toContain("Timetable");
  expect(labels("public")).toEqual([
    "Home",
    "About",
    "Programs",
    "Branches",
    "Contact",
    "Announcements",
    "Admissions",
  ]);
  expect(labels("admin")).toContain("Public site");
});

test("hrefs are built from the role base path", () => {
  const hrefs = navForRole("public").map((i) => i.href);
  expect(hrefs).toEqual([
    "/",
    "/about",
    "/programs",
    "/branches",
    "/contact",
    "/announcements",
    "/admissions",
  ]);
  expect(navForRole("admin")[1].href).toBe("/admin/command-centre");
  expect(navForRole("parent")[0].href).toBe("/parent");
});

test("unknown sections have no label", () => {
  expect(sectionLabel("parent", "students")).toBeUndefined();
});

test("admin navigation has an Academics section guarded by academics.read", async () => {
  const { ADMIN_SECTION_PERMISSIONS } =
    await import("@/modules/identity-access/permissions");
  expect(navForRole("admin").map((i) => i.label)).toContain("Academics");
  expect(ADMIN_SECTION_PERMISSIONS.academics).toBe("academics.read");
});
