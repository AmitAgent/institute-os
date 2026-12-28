import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StaffForm } from "@/components/staff/staff-forms";
import type { FormState } from "@/modules/organisation/form-state";
import { staffTypeOptions } from "@/modules/staff/format";

afterEach(cleanup);

const form = (action = vi.fn()) =>
  render(
    <StaffForm
      action={action}
      branches={[{ value: "b", label: "North" }]}
      statuses={[{ value: "active", label: "Active" }]}
      types={staffTypeOptions}
    />,
  );
const type = () => screen.getByLabelText<HTMLSelectElement>(/^Staff type/);
const words = () => screen.queryByLabelText<HTMLInputElement>(/^Which work/);

it("asks which work only for the type Other, whose words are the only ones kept (ADR-0108)", () => {
  form();
  expect(words()).toBeNull();
  fireEvent.change(type(), { target: { value: "other" } });
  expect(words()).not.toBeNull();
  fireEvent.change(type(), { target: { value: "driver" } });
  expect(words()).toBeNull();
});

it("keeps the type, the words and the contact when the save is refused", async () => {
  const action = vi.fn(
    async (_state: FormState, data: FormData): Promise<FormState> => ({
      status: "error",
      message: "Check the form.",
      fieldErrors: { emergencyContactPhone: "Enter the phone." },
      values: Object.fromEntries(data) as Record<string, string>,
    }),
  );
  const { container } = form(action);
  const status = () => screen.getByLabelText<HTMLSelectElement>(/status/i);
  fireEvent.change(status(), { target: { value: "active" } });
  fireEvent.change(type(), { target: { value: "other" } });
  fireEvent.change(words()!, { target: { value: "Gardener" } });
  fireEvent.change(screen.getByLabelText(/^Contact name/), {
    target: { value: "Test Contact" },
  });
  fireEvent.submit(container.querySelector("form")!);
  await screen.findByText("Enter the phone.");
  await waitFor(() => expect(type().value).toBe("other"));
  expect(status().value).toBe("active");
  expect(words()!.value).toBe("Gardener");
  expect(screen.getByLabelText<HTMLInputElement>(/^Contact name/).value).toBe(
    "Test Contact",
  );
});
