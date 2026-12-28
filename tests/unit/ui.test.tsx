import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { ErrorState } from "@/components/ui/states";
import { Table } from "@/components/ui/table";

afterEach(() => cleanup());

test("button defaults to type=button and handles clicks", () => {
  const onClick = vi.fn();
  render(<Button onClick={onClick}>Save</Button>);
  const btn = screen.getByRole("button", { name: "Save" });
  expect(btn.getAttribute("type")).toBe("button");
  fireEvent.click(btn);
  expect(onClick).toHaveBeenCalledOnce();
});

test("form field links label, hint and error to the input", () => {
  render(<FormField label="Phone" hint="10 digits" error="Too short" />);
  const input = screen.getByLabelText("Phone");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  const described = input.getAttribute("aria-describedby") ?? "";
  expect(described.split(" ")).toHaveLength(2);
  expect(screen.getByText("Too short").id).toBe(described.split(" ")[1]);
});

test("alert uses alert role for errors and status role for info", () => {
  render(
    <>
      <Alert variant="error">Bad</Alert>
      <Alert variant="info">Fyi</Alert>
    </>,
  );
  expect(screen.getByRole("alert").textContent).toContain("Bad");
  expect(screen.getByRole("status").textContent).toContain("Fyi");
});

test("table shows headers and rows, and an empty state with no rows", () => {
  const { rerender } = render(
    <Table caption="People" headers={["Name"]} rows={[["Asha"]]} />,
  );
  expect(screen.getByRole("columnheader", { name: "Name" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "Asha" })).toBeTruthy();
  rerender(<Table caption="People" headers={["Name"]} rows={[]} />);
  expect(screen.getByText("Nothing here yet")).toBeTruthy();
});

test("the title columns of a table keep their column headings but show no label on a phone's card", () => {
  render(
    <Table
      caption="People"
      headers={["Name", "Class", "Phone"]}
      rows={[["Asha", "Nursery A", "98765"]]}
      titleColumns={2}
    />,
  );
  expect(screen.getByRole("columnheader", { name: "Class" })).toBeTruthy();
  const cells = screen.getAllByRole("cell");
  expect(cells.map((c) => c.getAttribute("data-label"))).toEqual([
    "",
    "",
    "Phone",
  ]);
  expect(cells.map((c) => c.hasAttribute("data-title"))).toEqual([
    true,
    true,
    false,
  ]);
});

test("error state shows a retry button only when given a handler", () => {
  const onRetry = vi.fn();
  const { rerender } = render(<ErrorState />);
  expect(screen.queryByRole("button")).toBeNull();
  rerender(<ErrorState onRetry={onRetry} />);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).toHaveBeenCalledOnce();
});

test("dialog opens with an accessible name and closes via the button", () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  const onClose = vi.fn();
  render(
    <Dialog open onClose={onClose} title="Confirm">
      Body
    </Dialog>,
  );
  expect(screen.getByRole("dialog", { name: "Confirm" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledOnce();
});
