import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { MonthlyBills } from "@/components/finance/monthly-bills";
import type {
  GenerateBillsResult,
  MonthPreview,
} from "@/modules/finance/bills";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

const nobody = { count: 0, groups: [], students: [] };
const FIRST: MonthPreview = {
  period: "2027-01",
  count: 2,
  totalPaise: 250_000,
  groups: [
    { label: "Nursery", branchName: "North", count: 2, totalPaise: 250_000 },
  ],
  dueBeforeToday: 0,
  already: 1,
  cancelled: 0,
  nothingDue: 0,
  noFee: nobody,
  conflicts: nobody,
};
const DONE: MonthPreview = { ...FIRST, count: 0, totalPaise: 0, already: 3 };

function show(result: GenerateBillsResult | null, over = {}) {
  const preview = vi.fn(async () => DONE);
  const generate = vi.fn(async () => result);
  render(
    <MonthlyBills
      first={{ ...FIRST, ...over }}
      canMake
      canAddFee
      preview={preview}
      generate={generate}
    />,
  );
  return { preview, generate };
}
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

it("asks first, sends back what was shown, and says what was made", async () => {
  const { generate } = show({ status: "done", count: 2, totalPaise: 250_000 });
  expect(screen.getByText("1 student already has a bill")).toBeTruthy();
  press("Make 2 bills");
  expect(generate).not.toHaveBeenCalled();
  expect(
    screen.getByRole("heading", { name: "Make 2 bills for January 2027?" }),
  ).toBeTruthy();
  press("Yes, make the bills");
  await waitFor(() =>
    expect(screen.getByText(/^Made 2 bills for January 2027/)).toBeTruthy(),
  );
  expect(generate).toHaveBeenCalledWith("2027-01", {
    count: 2,
    totalPaise: 250_000,
  });
  expect(screen.queryByRole("button", { name: /^Make/ })).toBeNull();
});

it("says that nothing was made when something changed or failed", async () => {
  show({ status: "changed" });
  press("Make 2 bills");
  press("Yes, make the bills");
  await waitFor(() =>
    expect(screen.getByText(/so no bill was made/)).toBeTruthy(),
  );
  cleanup();
  show(null);
  press("Make 2 bills");
  press("Yes, make the bills");
  await waitFor(() =>
    expect(screen.getByText(/No bill was made. Please try/)).toBeTruthy(),
  );
});

it("names the students with no fee set, and warns when bills would be overdue at once", () => {
  show(null, {
    dueBeforeToday: 2,
    noFee: {
      count: 1,
      groups: [{ label: "LKG", branchName: "North", count: 1, totalPaise: 0 }],
      students: [
        {
          accountId: "a",
          studentName: "Pupil One",
          admissionNumber: "7",
          group: "LKG",
          branchName: "North",
          feeHeadName: null,
        },
      ],
    },
  });
  expect(
    screen.getByRole("heading", { name: "No fee set: 1 student" }),
  ).toBeTruthy();
  expect(screen.getByText("LKG · North: 1")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Pupil One" }).getAttribute("href"),
  ).toBe("/admin/fees/accounts/a");
  expect(screen.getByText(/would be overdue at once/)).toBeTruthy();
});
