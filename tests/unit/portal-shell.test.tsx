import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AppShell } from "@/components/shared/app-shell";
import { groupNav, navForRole, quickNav } from "@/lib/navigation";
import {
  visibleNav,
  workOf,
} from "@/modules/identity-access/navigation-access";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  OWNER_ROLE_KEY,
  ROLE_TEMPLATES,
} from "@/modules/identity-access/role-templates";
import { parseTenantRecord } from "@/modules/tenancy/validators";
import { record } from "./tenancy/fixtures";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/admin/fees/payments",
}));
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
});
afterEach(() => cleanup());

const tenant = (theme?: string) => {
  const parsed = parseTenantRecord(
    record({
      branding: { ...record().branding!, ...(theme ? { theme } : {}) },
    }),
  );
  if (parsed.kind !== "ok") throw new Error("fixture must be valid");
  return parsed.config;
};
const all = navForRole("admin");

test("a tenant without a stored theme gets modern", () => {
  expect(tenant().branding.theme).toBe("modern");
});

describe("menu groups", () => {
  test("keep every entry exactly once, and every entry has a group", () => {
    const groups = groupNav(all)!;
    expect(groups.flatMap((g) => g.items.map((i) => i.href)).sort()).toEqual(
      all.map((i) => i.href).sort(),
    );
    expect(groups.map((g) => g.key)).not.toContain("more");
  });
  test("show an entry nobody put in a group, and nothing that was not given", () => {
    const given = [
      ...all.slice(0, 12),
      { slug: "new-thing", label: "New", href: "/admin/new-thing" },
    ];
    const shown = groupNav(given)!.flatMap((g) => g.items);
    expect(shown).toHaveLength(given.length);
    expect(shown.map((i) => i.slug)).toContain("new-thing");
  });
  test("a short menu is not grouped", () => {
    expect(groupNav(navForRole("parent"))).toBeNull();
  });
  test("the phone's four entries are only ever ones the person has", () => {
    const few = all.filter((i) => ["", "tasks", "fees"].includes(i.slug));
    expect(quickNav(few).map((i) => i.slug)).toEqual(["", "fees", "tasks"]);
    expect(quickNav(all).map((i) => i.slug)).toEqual([
      "",
      "attendance",
      "students",
      "fees",
    ]);
  });
});

describe("the phone's entries by work", () => {
  const staff = (role: string) => {
    const permissions = new Set(
      ROLE_TEMPLATES.find((r) => r.key === role)!.permissions,
    );
    const context = { permissions } as unknown as AccessContext;
    return quickNav(visibleNav("admin", context), workOf(context));
  };
  test("a teacher has Attendance, Homework, Marks and Timetable", () => {
    expect(staff("teacher").map((i) => [i.label, i.href])).toEqual([
      ["Attendance", "/admin/attendance"],
      ["Homework", "/admin/homework"],
      ["Marks", "/admin/exams"],
      ["Timetable", "/admin/timetable"],
    ]);
  });
  test("the owner has Dashboard, Attendance, Students and Fees; other office staff what they may open of it", () => {
    expect(staff(OWNER_ROLE_KEY).map((i) => i.label)).toEqual([
      "Dashboard",
      "Attendance",
      "Students",
      "Fees",
    ]);
    for (const role of ["principal", "accountant", "branch_coordinator"])
      expect(staff(role)[0]!.label).toBe("Dashboard");
    expect(staff("accountant").map((i) => i.label)).toContain("Fees");
  });
});

describe.each(["modern", "classic"])("the %s shell", (theme) => {
  const show = (props: { search?: boolean } = {}) =>
    render(
      <AppShell
        role="admin"
        tenant={tenant(theme)}
        person={{ name: "Asha Owner", email: "asha@example.in" }}
        {...props}
      >
        content
      </AppShell>,
    );

  test("has every entry in the main menu and marks the current one", () => {
    const { container } = show();
    expect(container.querySelector(`[data-theme="${theme}"]`)).toBeTruthy();
    const nav = container.querySelector('nav[aria-label="Main navigation"]')!;
    const links = [...nav.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href")).sort()).toEqual(
      all.map((i) => i.href).sort(),
    );
    expect(
      links
        .filter((a) => a.getAttribute("aria-current"))
        .map((a) => a.textContent),
    ).toEqual(["Fees"]);
  });
  test("Menu on a phone opens the whole list", () => {
    const { container } = show();
    const quick = screen.getByRole("navigation", { name: "Quick navigation" });
    expect(within(quick).getAllByRole("link")).toHaveLength(4);
    fireEvent.click(within(quick).getByRole("button", { name: "Menu" }));
    expect(container.querySelectorAll("dialog a")).toHaveLength(all.length);
  });
  test("search is there only when it is given", () => {
    show();
    expect(screen.queryByRole("search")).toBeNull();
    cleanup();
    show({ search: true });
    const form = screen.getByRole("search") as HTMLFormElement;
    // No address of its own: a parent's phone must not get into one (private-search.test.tsx).
    expect(form.getAttribute("action")).not.toContain("/admin");
    expect(
      within(form).getByLabelText("Search students").getAttribute("name"),
    ).toBe("q");
  });
  test("the profile menu has the name, sign-in security and sign out", () => {
    const { container } = show();
    const menu = container.querySelector(
      'summary[aria-label="Your account: Asha Owner"]',
    )!.parentElement!;
    expect(menu.textContent).toContain("asha@example.in");
    expect(menu.querySelector('a[href="/account/security"]')).toBeTruthy();
    expect(menu.textContent).toContain("Sign out");
  });
});
