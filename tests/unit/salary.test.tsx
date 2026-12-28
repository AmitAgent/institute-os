import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SalaryForm } from "@/components/salary/salary-form";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";
import { maintenanceBlocks } from "@/modules/maintenance/gate";
import type { FormState } from "@/modules/organisation/form-state";

afterEach(cleanup);

describe("salary permissions (ADR-0109)", () => {
  it("only the owner and the accountant have them", () => {
    for (const key of ["salary.read", "salary.manage"] as const)
      expect(
        ROLE_TEMPLATES.filter((t) => t.permissions.includes(key)).map(
          (t) => t.key,
        ),
      ).toEqual(["owner", "accountant"]);
  });

  it("stay closed for everyone while the institute is blocked", () => {
    for (const template of ROLE_TEMPLATES)
      for (const key of ["salary.read", "salary.manage"] as const)
        expect(
          maintenanceBlocks("blocked", key, new Set(template.permissions)),
          template.key,
        ).toBe(true);
  });
});

it("only the salary module reads the salary tables", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) =>
      /salarySetup|salary_setup/.test(
        readFileSync(join("src", file), "utf8").replace(/saveSalarySetup/g, ""),
      ),
    )
    .map((file) => file.replace(/modules\/salary\/.*/, "modules/salary"));
  expect([...new Set(files)].sort()).toEqual([
    "lib/db/schema/salary.ts",
    "modules/salary",
  ]);
});

it("the form adds and removes lines, sends them allowances first, and keeps them after a refused save", async () => {
  let sent: [string, string][] = [];
  const action = vi.fn(
    async (_state: FormState, form: FormData): Promise<FormState> => {
      sent = [...form.entries()].map(([k, v]) => [k, String(v)]);
      return {
        status: "error",
        message: "Check the form.",
        fieldErrors: { "items.1.amount": "Enter an amount in rupees." },
        values: { monthly: "9000", payDay: "7", from: "2026-08" },
      };
    },
  );
  const { container } = render(
    <SalaryForm
      action={action}
      staffId="s1"
      month="2026-08"
      items={[{ kind: "deduction", name: "Fund", amount: "x" }]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Add an allowance" }));
  const [name] = screen.getAllByLabelText("Name");
  fireEvent.change(name!, { target: { value: "Travel" } });
  fireEvent.change(screen.getAllByLabelText("Amount (₹)")[0]!, {
    target: { value: "500" },
  });
  fireEvent.submit(container.querySelector("form")!);
  await screen.findByText("Enter an amount in rupees.");
  expect(sent.filter(([k]) => k.startsWith("item"))).toEqual([
    ["itemKind", "allowance"],
    ["itemName", "Travel"],
    ["itemAmount", "500"],
    ["itemKind", "deduction"],
    ["itemName", "Fund"],
    ["itemAmount", "x"],
  ]);
  const names = () =>
    screen
      .queryAllByLabelText<HTMLInputElement>("Name")
      .map((input) => input.value);
  await waitFor(() => expect(names()).toEqual(["Travel", "Fund"]));
  fireEvent.click(screen.getByRole("button", { name: "Remove Fund" }));
  expect(names()).toEqual(["Travel"]);
});
