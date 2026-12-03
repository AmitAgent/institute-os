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
  expect(links).toEqual(["Home", "Attendance", "Fees", "Homework", "Results"]);
  expect(
    within(nav)
      .getByRole("link", { name: "Fees" })
      .getAttribute("aria-current"),
  ).toBe("page");
  expect(
    screen.getByRole("link", { name: "Skip to main content" }),
  ).toBeTruthy();
});

test("dev role switch shows in development", () => {
  render(
    <AppShell role="admin" tenant={tenant}>
      x
    </AppShell>,
  );
  expect(
    screen.getByRole("region", { name: "Switch experience" }),
  ).toBeTruthy();
});

test("dev role switch is hidden in production", () => {
  vi.stubEnv("NODE_ENV", "production");
  render(
    <AppShell role="admin" tenant={tenant}>
      x
    </AppShell>,
  );
  expect(
    screen.queryByRole("region", { name: "Switch experience" }),
  ).toBeNull();
  expect(screen.queryByText("Development only")).toBeNull();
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
