import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { GuardianAccess } from "@/components/students/guardian-access";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";
import type { AccessList, AccessRow } from "@/modules/students/guardian-access";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

const row = (id: string, over: Partial<AccessRow> = {}): AccessRow => ({
  guardianId: id,
  name: `Parent ${id}`,
  phone: "9811100001",
  email: `${id}@example.in`,
  students: [{ id: `s${id}`, name: `Pupil ${id}`, groups: ["Nursery A"] }],
  login: "none",
  messages: "no",
  areas: [],
  needsAreas: true,
  ...over,
});
const LIST: AccessList = {
  rows: [
    row("a"),
    row("b", { login: "waiting", areas: ["fees"], needsAreas: false }),
    row("c", { login: "no_email", email: null, messages: "stopped" }),
    row("d", { login: "invited", messages: "yes" }),
  ],
  total: 4,
  page: 1,
  pages: 1,
  groups: [],
  days: [],
};

function show() {
  const work = {
    load: vi.fn(async () => LIST),
    makeLogins: vi.fn(async () => ({
      created: 0,
      skipped: [{ name: "Parent a", reason: "unavailable" as const }],
    })),
    sendInvites: vi.fn(async () => ({
      sent: 0,
      failed: 1,
      notConfigured: false,
    })),
    recordAgreement: vi.fn(async () => ({ guardians: 2 })),
  };
  render(
    <GuardianAccess
      first={LIST}
      areaOptions={[
        { value: "fees", label: "Fees" },
        { value: "results", label: "Results" },
      ]}
      {...work}
    />,
  );
  return work;
}
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const tickAll = () =>
  fireEvent.click(screen.getByLabelText("Tick all on this page (4)"));

it("each button counts only the guardians its step is for", () => {
  show();
  for (const name of [
    "Make logins",
    "Send invites",
    "Record message permission",
  ])
    expect(button(name).disabled, name).toBe(true);
  tickAll();
  for (const name of [
    "Make logins (1)",
    "Send invites (1)",
    "Record message permission (2)",
  ])
    expect(button(name).disabled, name).toBe(false);
});

it("making logins asks what they may see, sends nothing, and names who got none", async () => {
  const { makeLogins, sendInvites } = show();
  tickAll();
  fireEvent.click(button("Make logins (1)"));
  expect(screen.getByText(/No email is sent now/)).toBeTruthy();
  const yes = button("Yes, make 1 login");
  expect(yes.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("Fees"));
  fireEvent.click(yes);
  await waitFor(() =>
    expect(
      screen.getByText(/Parent a: this email already belongs/),
    ).toBeTruthy(),
  );
  expect(makeLogins).toHaveBeenCalledWith(["a"], ["fees"]);
  expect(sendInvites).not.toHaveBeenCalled();
  // Every step starts from new ticks.
  expect(button("Make logins").disabled).toBe(true);
});

it("invites go out only after the confirmation, and a failure is said", async () => {
  const { sendInvites } = show();
  tickAll();
  fireEvent.click(button("Send invites (1)"));
  expect(sendInvites).not.toHaveBeenCalled();
  fireEvent.click(button("Yes, send 1 invite"));
  await waitFor(() => expect(screen.getByText(/^Not sent: 1/)).toBeTruthy());
  expect(sendInvites).toHaveBeenCalledWith(["b"]);
});

it("message permission needs the ticked box and how they agreed, each time anew", async () => {
  const { recordAgreement } = show();
  tickAll();
  fireEvent.click(button("Record message permission (2)"));
  const box = () =>
    screen.getByLabelText<HTMLInputElement>(
      "Parent agreed to messages (admission form / in person)",
    );
  expect(box().checked).toBe(false);
  expect(button("Yes, 2 parents agreed").disabled).toBe(true);
  fireEvent.click(box());
  expect(button("Yes, 2 parents agreed").disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("How did they agree?"), {
    target: { value: "admission_form" },
  });
  fireEvent.click(button("Yes, 2 parents agreed"));
  await waitFor(() =>
    expect(screen.getByText(/recorded for 2 guardians/)).toBeTruthy(),
  );
  expect(recordAgreement).toHaveBeenCalledWith(["a", "b"], {
    agreed: true,
    how: "admission_form",
  });
  tickAll();
  fireEvent.click(button("Record message permission (2)"));
  expect(box().checked).toBe(false);
});

it("only the owner has the permission to begin with", () => {
  expect(
    ROLE_TEMPLATES.filter((t) =>
      t.permissions.includes("guardians.onboard"),
    ).map((t) => t.key),
  ).toEqual(["owner"]);
});
