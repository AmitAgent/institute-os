import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { SalaryRun } from "@/components/salary/salary-run";
import type { FormState } from "@/modules/organisation/form-state";
import type { SalaryToPay } from "@/modules/salary/run";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(cleanup);

const row = (netPaise: number): SalaryToPay => ({
  staffId: "s1",
  name: "Test Driver",
  branchName: "North",
  setupId: "x",
  days: {
    monthDays: 31,
    employedDays: 31,
    lostHalves: 3,
    paidLeaveHalves: 2,
    unmarkedDays: 1,
    leaveWithoutRequest: 2,
  },
  amounts: {
    monthlyPaise: netPaise + 1_500_00,
    allowancesPaise: 0,
    notEmployedPaise: 0,
    leavePaise: 1_500_00,
    deductionsPaise: 0,
    advancePaise: 0,
    netPaise,
    recoveries: [],
  },
  advanceLeftPaise: 0,
  dueOn: "2026-09-07",
});
const show = (answer: FormState, rows = [row(28_500_00)], canPay = true) => {
  const action = vi.fn<(s: FormState, f: FormData) => Promise<FormState>>(
    async () => answer,
  );
  const props = { month: "2026-08", today: "2026-08-31", canPay, action };
  const view = render(<SalaryRun {...props} rows={rows} />);
  return {
    action,
    again: (next: SalaryToPay[]) =>
      view.rerender(<SalaryRun {...props} rows={next} />),
  };
};

it("shows how the amount came about, and sends the amount that was on the screen", async () => {
  const { action } = show({ status: "success", message: "Recorded." });
  fireEvent.click(screen.getByRole("button", { name: "Pay Test Driver" }));
  screen.getByText("Without pay: 1.5 days");
  screen.getByText("Paid leave: 1 day.");
  screen.getByText("1 day has no attendance mark and counts as worked.");
  screen.getByText(/2 days are marked as leave without approved leave/);
  fireEvent.click(screen.getByRole("button", { name: /Record payment of/ }));
  await screen.findByText("Recorded.");
  const sent = Object.fromEntries(action.mock.calls[0]![1].entries());
  expect(sent).toMatchObject({
    staffId: "s1",
    month: "2026-08",
    seenPaise: "2850000",
    method: "cash",
    paidOn: "2026-08-31",
  });
});

it("when the amount changed, the open window shows why nothing was paid and the new amount", async () => {
  const { again } = show({
    status: "error",
    message: "The amount has changed.",
    fieldErrors: {},
    values: {},
  });
  fireEvent.click(screen.getByRole("button", { name: "Pay Test Driver" }));
  fireEvent.click(screen.getByRole("button", { name: /Record payment of/ }));
  await waitFor(() => screen.getByText("The amount has changed."));
  again([row(27_500_00)]);
  expect(
    screen.getByRole("button", { name: /Record payment of .*27,500/ }),
  ).toBeTruthy();
});

it("without the permission, or before the month's last day, there is only a look", () => {
  show({ status: "success", message: "" }, undefined, false);
  fireEvent.click(
    screen.getByRole("button", { name: "See details Test Driver" }),
  );
  screen.getByText("Without pay: 1.5 days");
  expect(screen.queryByRole("button", { name: /Record/ })).toBeNull();
});
