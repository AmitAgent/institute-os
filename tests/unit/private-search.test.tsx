import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NumberResults } from "@/components/students/number-results";
import { setNumberSearch } from "@/components/students/number-search";
import { StudentSearchForm } from "@/components/students/student-search-form";
import { isPrivateSearch } from "@/lib/private-search";
import type { StudentRows } from "@/modules/students/student-list";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

beforeEach(() => {
  vi.clearAllMocks();
  setNumberSearch(null);
});
afterEach(cleanup);

const rows = (fullName: string): StudentRows => ({
  items: [
    {
      id: fullName,
      fullName,
      dateOfBirth: "2014-06-01",
      admissionNumber: "A-7",
      groups: [],
      guardian: null,
    },
  ],
  page: 1,
  hasNext: true,
});

it("knows what can be a phone or an admission number", () => {
  for (const text of ["98765", "+91 98765 43210", "ADM/7", "Asha 2", "९८७"])
    expect(isPrivateSearch(text), text).toBe(true);
  for (const text of ["Asha", "asha k.", "आशा", "", null, undefined])
    expect(isPrivateSearch(text), String(text)).toBe(false);
});

it("puts a name in the address, and never a number", async () => {
  const { container } = render(
    <StudentSearchForm>
      <input name="q" aria-label="search" />
    </StudentSearchForm>,
  );
  const search = async (value: string) => {
    fireEvent.change(screen.getByLabelText("search"), { target: { value } });
    await act(async () => fireEvent.submit(container.querySelector("form")!));
    return router.push.mock.lastCall![0];
  };
  expect(await search(" Asha K ")).toBe("/admin/students?q=Asha+K");
  expect(await search("98765 43210")).toBe("/admin/students?by=number");
  expect(await search("")).toBe("/admin/students");
  // Without an address of its own, the form can not put its text in one before the page is ready.
  expect(container.querySelector("form")!.getAttribute("action")).not.toContain(
    "/admin",
  );
});

it("asks for the number in memory, shows the newest answer, and keeps it out of the page links", async () => {
  const answers = new Map<string, (list: StudentRows) => void>();
  const search = vi.fn(
    (text: string) =>
      new Promise<StudentRows>((resolve) => answers.set(text, resolve)),
  );
  setNumberSearch("1111");
  render(<NumberResults page={1} withGuardians={false} search={search} />);
  act(() => setNumberSearch("2222"));
  await act(async () => answers.get("2222")!(rows("Second")));
  await act(async () => answers.get("1111")!(rows("First")));
  expect(screen.getAllByText("Second").length).toBeGreaterThan(0);
  expect(screen.queryByText("First")).toBeNull();
  const links = screen
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"));
  expect(links).toContain("/admin/students?by=number&page=2");
  expect(links.join()).not.toContain("2222");
});

it("a name searched from the number results is not sent back to the full list", async () => {
  setNumberSearch("1111");
  const { container } = render(
    <>
      <StudentSearchForm>
        <input name="q" defaultValue="Asha" />
      </StudentSearchForm>
      <NumberResults
        page={1}
        withGuardians={false}
        search={async () => rows("First")}
      />
    </>,
  );
  await act(async () => fireEvent.submit(container.querySelector("form")!));
  expect(router.push).toHaveBeenCalledWith("/admin/students?q=Asha");
  expect(router.replace).not.toHaveBeenCalled();
});

it("shows everyone after a reload, and says when a search failed", async () => {
  const search = vi.fn(async () => null);
  render(<NumberResults page={1} withGuardians={false} search={search} />);
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith("/admin/students"),
  );
  expect(search).not.toHaveBeenCalled();
  act(() => setNumberSearch("1234"));
  await waitFor(() =>
    expect(screen.getByText(/search did not work/)).toBeTruthy(),
  );
});
