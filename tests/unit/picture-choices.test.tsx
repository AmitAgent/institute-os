import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PracticeRunner } from "@/components/education/practice-view";
import type { PracticeAttemptView } from "@/modules/education/practice";

vi.mock("server-only", () => ({}));

function show(options: string[]) {
  const attempt = {
    attemptId: "a",
    title: "Trees",
    language: "en",
    currentIndex: 0,
    questionCount: 1,
    questions: [
      {
        index: 0,
        type: "multiple_choice",
        prompt: "Look at the picture.",
        picture: "tree",
        options,
        response: "",
        outcome: null,
        hint: null,
        canAskHint: false,
        feedback: [],
        expectedAnswer: null,
      },
    ],
  } as unknown as PracticeAttemptView;
  const none = () => {};
  render(
    <PracticeRunner
      attempt={attempt}
      lang="en"
      actions={{
        start: none,
        save: none,
        hint: none,
        move: none,
        finish: none,
      }}
    />,
  );
}

describe("picture question tiles (ADR-0098)", () => {
  it("shows very short answers in very large type", () => {
    show(["3", "U"]);
    expect(screen.getByText("3").className).toContain("text-4xl");
  });

  it("shows worded answers in normal type, so they fit a phone", () => {
    show(["It gives us shade", "No"]);
    expect(screen.getByText("It gives us shade").className).toContain(
      "text-lg",
    );
    expect(screen.getByText("No").className).toContain("text-lg");
  });
});
