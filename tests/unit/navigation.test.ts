import { execFileSync } from "node:child_process";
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

test("every menu entry has a page of its own, and git has every page", () => {
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8" }).split("\0").filter(Boolean);
  const pages = new Set(git("ls-files", "-z", "--", "src/app"));
  const base = {
    public: "src/app/(public)",
    admin: "src/app/(admin)/admin",
    parent: "src/app/(parent)/parent",
    student: "src/app/(student)/student",
  } as const;
  const missing = (Object.keys(base) as (keyof typeof base)[]).flatMap((role) =>
    navForRole(role)
      .map((i) => `${base[role]}/${i.slug ? `${i.slug}/` : ""}page.tsx`)
      .filter((file) => !pages.has(file)),
  );
  expect(missing).toEqual([]);
  // A rule in .gitignore once hid the lesson coverage pages: they worked only on the computer they were written on.
  const ignored = git(
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--",
    "src",
  ).filter((file) => /\.(tsx?|md|css)$/.test(file));
  expect(ignored).toEqual([]);
});
