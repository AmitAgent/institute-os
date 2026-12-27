import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RoleAssistant,
  type RoleAskState,
} from "@/components/assistant/role-assistant";
import { messages } from "@/lib/messages";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/students" }));
const m = messages.assistant.role;

afterEach(cleanup);

function openPanel(...replies: RoleAskState[]) {
  const ask = vi.fn();
  for (const r of replies) ask.mockResolvedValueOnce(r);
  render(<RoleAssistant audience="teacher" askAction={ask} />);
  fireEvent.click(screen.getAllByRole("button", { name: /Ask Assistant/ })[0]!);
  const send = (text: string) => {
    fireEvent.change(screen.getByLabelText(messages.assistant.label), {
      target: { value: text },
    });
    fireEvent.click(
      screen.getByRole("button", { name: messages.assistant.ask }),
    );
  };
  return { ask, send };
}

/** Phase 91 (ADR-0100): the panel shows the AI's text as text, marked as AI, with its sources. */
describe("role assistant panel", () => {
  it("shows the answer as plain text with its sources, and sends the last question with the next", async () => {
    const { ask, send } = openPanel(
      {
        ok: true,
        answer: {
          status: "answer",
          language: "en",
          text: "<img src=x onerror=alert(1)> Two were absent.",
          sources: [
            { label: "Students", href: "/admin/students" },
            { label: "Attendance register", href: null },
          ],
        },
      },
      { ok: false, message: messages.assistant.errors.daily_limit },
    );
    send("Who was absent?");
    await screen.findByText(/<img src=x onerror=alert\(1\)> Two were absent/);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText(m.aiNote)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Students" }).getAttribute("href"),
    ).toBe("/admin/students");
    expect(
      screen.queryByRole("link", { name: "Attendance register" }),
    ).toBeNull();
    send("And yesterday?");
    await screen.findByText(messages.assistant.errors.daily_limit);
    expect(ask).toHaveBeenLastCalledWith({
      question: "And yesterday?",
      previous: "Who was absent?",
      pathname: "/admin/students",
    });
  });

  it("answers off-topic questions with the fixed words, and closes with Escape", async () => {
    const { send } = openPanel({
      ok: true,
      answer: { status: "offTopic", language: "hi", text: "", sources: [] },
    });
    send("क्रिकेट?");
    await screen.findByText(m.fixed.offTopic.hi);
    expect(screen.queryByText(m.aiNote)).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
