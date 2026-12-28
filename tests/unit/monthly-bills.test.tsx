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
  RepairResult,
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
  noAccount: { count: 0, students: [] },
  noFee: nobody,
  conflicts: nobody,
};
const DONE: MonthPreview = { ...FIRST, count: 0, totalPaise: 0, already: 3 };

function show(
  result: GenerateBillsResult | null,
  over = {},
  repaired: RepairResult | null = null,
  after = DONE,
) {
  const preview = vi.fn(async () => after);
  const repair = vi.fn(async () => repaired);
  const generate = vi.fn(async () => result);
  render(
    <MonthlyBills
      first={{ ...FIRST, ...over }}
      canMake
      canAddFee
      preview={preview}
      generate={generate}
      repair={repair}
    />,
  );
  return { preview, generate, repair };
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

const NO_ACCOUNT = {
  noAccount: {
    count: 3,
    students: [
      {
        enrollmentId: "e",
        studentId: "s",
        studentName: "Pupil Two",
        admissionNumber: "8",
        branchName: "North",
      },
    ],
  },
};
it("warns about students with no fee account, and opens the accounts only after a confirmation", async () => {
  const { repair, generate } = show(
    { status: "done", count: 2, totalPaise: 250_000 },
    NO_ACCOUNT,
    { status: "done", count: 3 },
    { ...FIRST, count: 5, totalPaise: 625_000 },
  );
  expect(
    screen.getByRole("heading", { name: "3 students have no fee account" }),
  ).toBeTruthy();
  // It must not say that every student has a fee: these three were never looked at.
  expect(screen.queryByText("Every student has a fee.")).toBeNull();
  press("Make 2 bills");
  expect(screen.getByText(/^3 students have no fee account and/)).toBeTruthy();
  press("Repair 3 fee accounts");
  expect(repair).not.toHaveBeenCalled();
  press("Yes, open them");
  await waitFor(() =>
    expect(screen.getByText(/^Opened 3 fee accounts/)).toBeTruthy(),
  );
  expect(repair).toHaveBeenCalledWith(3);
  expect(generate).not.toHaveBeenCalled();
  expect(screen.queryByText(/have no fee account$/)).toBeNull();
  expect(screen.getByRole("button", { name: "Make 5 bills" })).toBeTruthy();
});

it("says that no account was opened when the number changed or it failed", async () => {
  show(null, NO_ACCOUNT, { status: "changed" });
  press("Repair 3 fee accounts");
  press("Yes, open them");
  await waitFor(() =>
    expect(screen.getByText(/so nothing was opened/)).toBeTruthy(),
  );
  cleanup();
  show(null, NO_ACCOUNT, null);
  press("Repair 3 fee accounts");
  press("Yes, open them");
  await waitFor(() =>
    expect(screen.getByText(/No fee account was opened/)).toBeTruthy(),
  );
});
