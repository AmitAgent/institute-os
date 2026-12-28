import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { VerifyGuardians } from "@/components/students/verify-guardians";
import type { VerifyQueue } from "@/modules/students/verify-queue";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

const row = (n: number, guardianId = `g${n}`) => ({
  linkId: `l${n}`,
  guardianId,
  studentId: `s${n}`,
  studentName: `Pupil ${n}`,
  groups: ["Nursery A"],
  guardianName: `Parent ${n}`,
  phone: `981110000${n}`,
  relation: "Mother",
  addedOn: "28 Dec 2026",
});
const queue = (rows: VerifyQueue["rows"]): VerifyQueue => ({
  rows,
  total: rows.length,
  waiting: rows.length,
  page: 1,
  pages: 1,
  groups: [{ value: "a", label: "Nursery A", count: rows.length }],
  days: [{ value: "2026-12-28", label: "28 Dec 2026", count: rows.length }],
});
// Pupils 1 and 2 are brothers: one guardian.
const FIRST = queue([row(1, "same"), row(2, "same"), row(3)]);

function show(verified: number) {
  const load = vi.fn(async () => queue([]));
  const verify = vi.fn(async () => ({ verified }));
  render(
    <VerifyGuardians
      first={FIRST}
      methods={[{ value: "in_person", label: "In person" }]}
      load={load}
      verify={verify}
    />,
  );
  return { load, verify };
}
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });

it("ticks all, says how many guardians and students, and saves only after a choice and a confirmation", async () => {
  const { load, verify } = show(3);
  expect(button("Mark verified").disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("Tick all on this page (3)"));
  fireEvent.click(button("Mark verified (3)"));
  expect(verify).not.toHaveBeenCalled();
  expect(
    screen.getByRole("heading", { name: "Mark 2 guardians as verified?" }),
  ).toBeTruthy();
  expect(screen.getByText(/the guardians of 3 students/)).toBeTruthy();
  const confirm = button("Yes, mark 2 verified");
  expect(confirm.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("How did you check?"), {
    target: { value: "in_person" },
  });
  fireEvent.click(confirm);
  await waitFor(() => expect(screen.getByText("Verified: 3.")).toBeTruthy());
  expect(verify).toHaveBeenCalledWith(["l1", "l2", "l3"], "in_person");
  expect(load).toHaveBeenCalledOnce();
  expect(screen.getByText("Every guardian is verified")).toBeTruthy();
});

it("says so when someone else had already changed one of them", async () => {
  show(1);
  fireEvent.click(screen.getByLabelText("Tick Parent 1, guardian of Pupil 1"));
  fireEvent.click(screen.getByLabelText("Tick Parent 3, guardian of Pupil 3"));
  fireEvent.click(button("Mark verified (2)"));
  fireEvent.change(screen.getByLabelText("How did you check?"), {
    target: { value: "in_person" },
  });
  fireEvent.click(button("Yes, mark 2 verified"));
  await waitFor(() =>
    expect(screen.getByText(/already been changed by someone/)).toBeTruthy(),
  );
});

it("filters without putting anything in the page address", async () => {
  const { load } = show(0);
  const address = window.location.href;
  fireEvent.click(screen.getByLabelText("Tick Parent 3, guardian of Pupil 3"));
  fireEvent.change(screen.getByLabelText("Student, guardian or phone"), {
    target: { value: "9811100003" },
  });
  fireEvent.click(button("Search"));
  await waitFor(() =>
    expect(load).toHaveBeenCalledWith({ search: "9811100003", page: 1 }),
  );
  expect(window.location.href).toBe(address);
  await waitFor(() =>
    expect(
      screen.getByText("No unverified guardian matches these filters"),
    ).toBeTruthy(),
  );
});

it("keeps the chosen class in the filter when its last guardian has been verified", async () => {
  show(1);
  const filter = screen.getByLabelText<HTMLSelectElement>("Class or batch");
  fireEvent.change(filter, { target: { value: "a" } });
  await waitFor(() => expect(screen.getByText("Nursery A (0)")).toBeTruthy());
  expect(filter.value).toBe("a");
});
