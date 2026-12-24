import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  PromotionForm,
  type PromotionState,
} from "@/components/academics/promotion-form";

afterEach(() => cleanup());

const form = (
  action: (s: PromotionState, f: FormData) => Promise<PromotionState>,
) =>
  render(
    <PromotionForm
      action={action}
      sectionId="source"
      targets={[
        { year: "2027-28", sections: [{ value: "t", label: "UKG · A" }] },
      ]}
      students={[
        { enrollmentId: "e1", name: "Asha", detail: null },
        { enrollmentId: "e2", name: "Ravi", detail: "A-2" },
      ]}
      warning="Promote after final results are entered."
    />,
  );

it("starts with everyone ticked, then shows both classes and the counts before confirming", async () => {
  const action = vi.fn(
    async (_: PromotionState, f: FormData): Promise<PromotionState> => ({
      step: "preview",
      chosen: {
        targetSectionId: String(f.get("targetSectionId")),
        enrollmentIds: f.getAll("enrollmentId").map(String),
      },
      from: "LKG · A (2026-27)",
      to: "UKG · A (2027-28)",
      promote: ["Asha"],
      alreadyPlaced: [],
      unticked: ["Ravi"],
      gone: 0,
    }),
  );
  form(action);
  const boxes = screen.getAllByRole<HTMLInputElement>("checkbox");
  expect(boxes.map((b) => b.checked)).toEqual([true, true]);
  expect(screen.getByText(/after final results/)).toBeTruthy();
  fireEvent.click(boxes[1]!);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "t" } });
  fireEvent.click(screen.getByRole("button", { name: "Show preview" }));

  await waitFor(() =>
    expect(
      screen.getByText("LKG · A (2026-27) → UKG · A (2027-28)"),
    ).toBeTruthy(),
  );
  const sent = action.mock.calls[0]![1];
  expect(sent.getAll("enrollmentId")).toEqual(["e1"]);
  expect(sent.get("intent")).toBe("preview");
  expect(screen.getByText("Will be promoted: 1")).toBeTruthy();
  expect(screen.getByText("Not ticked, stay where they are: 1")).toBeTruthy();
  expect(screen.getByText(/after final results/)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Confirm promotion" }));
  await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
  const confirmed = action.mock.calls[1]![1];
  expect(confirmed.get("intent")).toBe("confirm");
  expect(confirmed.getAll("enrollmentId")).toEqual(["e1"]);
});
