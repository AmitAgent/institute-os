import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AppShell } from "@/components/shared/app-shell";
import { record } from "./tenancy/fixtures";
import { parseTenantRecord } from "@/modules/tenancy/validators";

const parsed = parseTenantRecord(record());
if (parsed.kind !== "ok") throw new Error("fixture must be valid");
const tenant = parsed.config;

vi.mock("next/navigation", () => ({ usePathname: () => "/parent/fees" }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

test("parent shell shows parent navigation and marks the current page", () => {
  render(
    <AppShell role="parent" tenant={tenant}>
      <p>content</p>
    </AppShell>,
  );
  const nav = screen.getByRole("navigation", { name: "Main navigation" });
  const links = within(nav)
    .getAllByRole("link")
    .map((a) => a.textContent);
  expect(links).toEqual([
    "Home",
    "Attendance",
    "Notices",
    "Fees",
    "Homework",
    "Results",
    "Requests",
    "Meetings",
    "Parent updates",
  ]);
  expect(
    within(nav)
      .getByRole("link", { name: "Fees" })
      .getAttribute("aria-current"),
  ).toBe("page");
  expect(
    screen.getByRole("link", { name: "Skip to main content" }),
  ).toBeTruthy();
});

test("there is no development role switch any more", () => {
  render(
    <AppShell role="admin" tenant={tenant}>
      x
    </AppShell>,
  );
  expect(screen.queryByText("Development only")).toBeNull();
  expect(screen.queryByRole("navigation", { name: "Switch to" })).toBeNull();
});

test("the portal switcher lists only the portals it is given", () => {
  render(
    <AppShell
      role="admin"
      tenant={tenant}
      portals={[{ role: "parent", href: "/parent" }]}
    >
      x
    </AppShell>,
  );
  const switcher = screen.getByRole("navigation", { name: "Switch to" });
  expect(
    within(switcher)
      .getAllByRole("link")
      .map((a) => a.textContent),
  ).toEqual(["Parent portal"]);
});

test("the shell shows exactly the navigation it is given", () => {
  render(
    <AppShell
      role="admin"
      tenant={tenant}
      nav={[{ slug: "", label: "Dashboard", href: "/admin" }]}
    >
      x
    </AppShell>,
  );
  const nav = screen.getByRole("navigation", { name: "Main navigation" });
  expect(
    within(nav)
      .getAllByRole("link")
      .map((a) => a.textContent),
  ).toEqual(["Dashboard"]);
});

test("header shows the tenant's name and the footer is tenant-driven", () => {
  render(
    <AppShell role="public" tenant={tenant}>
      x
    </AppShell>,
  );
  expect(screen.getAllByText("Alpha Test Institute").length).toBeGreaterThan(0);
  expect(screen.getByText(/Powered by Institute OS/)).toBeTruthy();
});
