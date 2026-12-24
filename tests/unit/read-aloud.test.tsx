import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PracticeRunner } from "@/components/education/practice-view";
import { ReadAloudButton } from "@/components/education/read-aloud-button";
import type {
  PracticeAttemptView,
  PracticeQuestionView,
} from "@/modules/education/practice";
import {
  pickVoice,
  speechLanguage,
  spokenParts,
} from "@/modules/education/read-aloud";

const q = (over: Partial<PracticeQuestionView> = {}): PracticeQuestionView => ({
  index: 0,
  type: "multiple_choice",
  prompt: "Which is a fruit?",
  options: ["Mango", "Chair"],
  response: "",
  hint: null,
  canAskHint: false,
  outcome: null,
  feedback: [],
  expectedAnswer: null,
  ...over,
});

describe("spoken text", () => {
  it("reads the prompt, then options, then only a visible hint and feedback", () => {
    expect(spokenParts(q({ canAskHint: true }), "en")).toEqual([
      "Which is a fruit?",
      "Mango",
      "Chair",
    ]);
    expect(
      spokenParts(
        q({
          hint: "It is sweet.",
          feedback: [{ text: "Well done.", source: "reviewed" }],
        }),
        "en",
      ),
    ).toEqual([
      "Which is a fruit?",
      "Mango",
      "Chair",
      "Hint. It is sweet.",
      "Well done.",
    ]);
  });

  it("never speaks the expected answer or the child's response", () => {
    const text = spokenParts(
      q({
        type: "fill_blank",
        prompt: "Half of 10 is ___",
        options: ["OPTION-NOT-SHOWN"],
        response: "SECRET-RESPONSE",
        expectedAnswer: "SECRET-ANSWER",
      }),
      "en",
    );
    expect(text).toEqual(["Half of 10 is blank"]);
  });

  it("does not reveal the count in a counting question", () => {
    const ask = (prompt: string) =>
      spokenParts(q({ prompt, options: ["2", "3", "4"] }), "en");
    expect(ask("How many? 🍎🍎🍎")).toEqual(["How many?", "2", "3", "4"]);
    for (const same of [
      "How many? 🍎",
      "How many? 🍎 🍎 🍎 🍎",
      "How many? ⭐⭐",
      "How many? ●●●●",
      "How many? 👩🏽‍🌾👩🏽‍🌾 🇮🇳 3️⃣ ❤️",
    ])
      expect(ask(same)).toEqual(ask("How many? 🍎🍎🍎"));
    expect(ask("Count 🍎, 🍎, 🍎, now")).toEqual(ask("Count 🍎, 🍎, now"));
  });

  it("says 'picture' for an emoji-only option, whatever it shows", () => {
    expect(spokenParts(q({ options: ["🍎🍎🍎", "Two 🍎"] }), "en")).toEqual([
      "Which is a fruit?",
      "picture",
      "Two",
    ]);
    expect(spokenParts(q({ options: ["🍎", "🍎🍎", "🍎🍎🍎"] }), "en")).toEqual(
      ["Which is a fruit?", "Look at the pictures."],
    );
    expect(
      spokenParts(q({ prompt: "🍎🍎", options: ["1", "2"] }), "hi"),
    ).toEqual(["चित्र देखिए।", "1", "2"]);
  });

  it("keeps numbers, the degree and triangle signs, and Hindi joiners", () => {
    const prompt = "△ABC में 30° + 5 = ___ क\u094D\u200Dष";
    expect(spokenParts(q({ type: "short_answer", prompt }), "hi")).toEqual([
      "△ABC में 30° + 5 = खाली जगह क\u094D\u200Dष",
    ]);
  });

  it("speaks True/False in the attempt's language", () => {
    const tf = q({ type: "true_false", prompt: "P", options: [] });
    expect(spokenParts(tf, "hi")).toEqual(["P", "सही", "गलत"]);
    expect(spokenParts(tf, "en")).toEqual(["P", "True", "False"]);
  });
});

describe("language and voice", () => {
  it("chooses Hindi, English, and Hinglish by its script", () => {
    expect(speechLanguage(q(), "hi")).toBe("hi-IN");
    expect(speechLanguage(q(), "en")).toBe("en-IN");
    expect(speechLanguage(q(), "hinglish")).toBe("en-IN");
    expect(speechLanguage(q({ prompt: "फल कौन सा है?" }), "hinglish")).toBe(
      "hi-IN",
    );
  });

  it("prefers the Indian voice, accepts Android's tag, and never another language", () => {
    const v = (lang: string) => ({ lang });
    expect(pickVoice([v("en-US"), v("en_IN")], "en-IN")?.lang).toBe("en_IN");
    expect(pickVoice([v("fr-FR"), v("en-GB")], "en-IN")?.lang).toBe("en-GB");
    expect(pickVoice([v("en-IN"), v("fil-PH")], "hi-IN")).toBeNull();
  });
});

class FakeUtterance {
  lang = "";
  rate = 1;
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(public text: string) {}
}

describe("read-aloud button", () => {
  let voices: { lang: string }[];
  let spoken: FakeUtterance[];
  let synth: EventTarget & {
    getVoices: () => { lang: string }[];
    speak: (u: FakeUtterance) => void;
    cancel: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    voices = [{ lang: "hi-IN" }, { lang: "en-IN" }];
    spoken = [];
    synth = Object.assign(new EventTarget(), {
      getVoices: () => voices,
      speak: (u: FakeUtterance) => void spoken.push(u),
      cancel: vi.fn(),
    });
    vi.stubGlobal("speechSynthesis", synth);
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const startButton = () =>
    screen.getByRole("button", { name: "Read aloud this question" });
  const stopButton = () =>
    screen.queryByRole("button", { name: "Stop reading aloud" });

  const attempt = (currentIndex: number, language = "en") =>
    ({
      attemptId: "a",
      language,
      currentIndex,
      questionCount: 2,
      questions: [
        q({ prompt: "How many? 🍎🍎🍎" }),
        q({ index: 1, type: "true_false", prompt: "Second", options: [] }),
      ],
    }) as unknown as PracticeAttemptView;
  const noop = () => {};
  const runner = (index: number, language?: string) => (
    <PracticeRunner
      attempt={attempt(index, language)}
      lang={language ?? "en"}
      actions={{
        start: noop,
        save: noop,
        hint: noop,
        move: noop,
        finish: noop,
      }}
    />
  );

  it("is absent when the browser cannot speak", () => {
    vi.unstubAllGlobals();
    render(<ReadAloudButton parts={["Hello"]} language="en-IN" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("speaks on tap, more slowly than normal, and stops on a second tap", () => {
    render(<ReadAloudButton parts={["One", "Two"]} language="hi-IN" />);
    expect(spoken).toEqual([]);
    fireEvent.click(startButton());
    expect(spoken.map((u) => u.text)).toEqual(["One", "Two"]);
    expect(spoken[0]!.lang).toBe("hi-IN");
    expect(spoken[0]!.rate).toBeLessThan(1);
    expect(spoken[0]!.rate).toBeGreaterThanOrEqual(0.8);
    synth.cancel.mockClear();
    fireEvent.click(stopButton()!);
    expect(synth.cancel).toHaveBeenCalled();
    expect(startButton()).toBeTruthy();
  });

  it("returns to the start button only after the last piece", () => {
    render(<ReadAloudButton parts={["One", "Two"]} language="en-IN" />);
    fireEvent.click(startButton());
    act(() => spoken[0]!.onend!());
    expect(stopButton()).toBeTruthy();
    act(() => spoken[1]!.onend!());
    expect(stopButton()).toBeNull();
  });

  it("stops on question change, when the page is left, and on unmount", () => {
    const { rerender, unmount } = render(runner(0));
    expect(screen.getByText("How many? 🍎🍎🍎")).toBeTruthy();
    fireEvent.click(startButton());
    expect(spoken[0]!.text).toBe("How many?");
    synth.cancel.mockClear();
    rerender(runner(1));
    expect(synth.cancel).toHaveBeenCalled();
    expect(stopButton()).toBeNull();

    fireEvent.click(startButton());
    synth.cancel.mockClear();
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(synth.cancel).toHaveBeenCalled();
    expect(stopButton()).toBeNull();

    synth.cancel.mockClear();
    unmount();
    expect(synth.cancel).toHaveBeenCalled();
  });

  it("says so when no voice matches, and clears it when voices arrive", () => {
    voices = [{ lang: "en-US" }];
    render(<ReadAloudButton parts={["नमस्ते"]} language="hi-IN" />);
    fireEvent.click(startButton());
    expect(spoken).toEqual([]);
    expect(screen.getByRole("status").textContent).toContain("no Hindi voice");
    voices = [{ lang: "hi-IN" }];
    act(() => void synth.dispatchEvent(new Event("voiceschanged")));
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(startButton());
    expect(spoken).toHaveLength(1);
  });

  it("shows Hindi True/False labels but still saves True and False", () => {
    render(runner(1, "hi"));
    expect(
      screen.getByRole<HTMLInputElement>("radio", { name: "सही" }).value,
    ).toBe("True");
    expect(
      screen.getByRole<HTMLInputElement>("radio", { name: "गलत" }).value,
    ).toBe("False");
  });
});
