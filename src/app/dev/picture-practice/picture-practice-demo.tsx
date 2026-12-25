"use client";
import { useState } from "react";
import {
  PracticeRunner,
  PracticeSummary,
} from "@/components/education/practice-view";
import { Button } from "@/components/ui/button";
import { parseActivityText } from "@/modules/education/activity-content";
import {
  PICTURE_SAMPLES,
  type PictureSample,
} from "@/modules/education/picture-samples";
import type { PracticeAttemptView } from "@/modules/education/practice";
import { checkAnswer, encouragement } from "@/modules/education/practice-check";

/**
 * Picture practice as a Nursery to UKG child sees it (ADR-0088): the real practice screens and the real answer check
 * on the sample questions, kept in this page only. No sign-in, no database, nothing saved.
 */
type State = {
  answers: string[];
  hints: number[];
  index: number;
  done: boolean;
};

const fresh = (count: number): State => ({
  answers: Array.from({ length: count }, () => ""),
  hints: [],
  index: 0,
  done: false,
});

function Attempt({ sample }: { sample: PictureSample }) {
  const questions = parseActivityText("question_set", sample.body).questions!;
  const [state, setState] = useState(() => fresh(questions.length));
  const views: PracticeAttemptView["questions"] = questions.map((q, index) => {
    const response = state.answers[index]!;
    const checked = checkAnswer(q, response);
    const outcome = checked === "unanswered" ? null : checked;
    return {
      index,
      type: q.type,
      prompt: q.prompt,
      picture: q.picture,
      options: q.options,
      optionPictures: q.optionPictures,
      response,
      outcome,
      hint: state.hints.includes(index) ? q.hint : null,
      canAskHint: !!q.hint && !state.hints.includes(index),
      feedback: !outcome
        ? []
        : outcome === "not_yet"
          ? [{ source: "reviewed_activity", text: q.feedback }]
          : [
              {
                source: "encouragement_bank",
                text: encouragement(
                  "understood",
                  sample.language,
                  `${sample.id}:${index}`,
                ),
              },
            ],
      expectedAnswer: state.done ? q.answer : null,
    };
  });
  const count = (outcome: string | null) =>
    views.filter((v) => v.outcome === outcome).length;
  const attempt = {
    attemptId: sample.id,
    title: sample.title,
    language: sample.language,
    currentIndex: state.index,
    questionCount: questions.length,
    questions: views,
    counts: {
      understood: count("understood"),
      notYet: count("not_yet"),
      toReview: 0,
      unanswered: count(null),
    },
    encouragement: state.done
      ? encouragement("finished", sample.language, sample.id)
      : null,
    teacherComment: null,
  } as unknown as PracticeAttemptView;
  const at = (form: FormData) => Number(form.get("index"));
  if (state.done)
    return (
      <div className="flex flex-col gap-4">
        <PracticeSummary attempt={attempt} lang={sample.language} />
        <Button
          className="self-start"
          onClick={() => setState(fresh(questions.length))}
        >
          Practise again
        </Button>
      </div>
    );
  return (
    <PracticeRunner
      attempt={attempt}
      lang={sample.language}
      actions={{
        start: () => {},
        save: (form) =>
          setState((s) => ({
            ...s,
            answers: s.answers.map((a, i) =>
              i === at(form) ? String(form.get("response") ?? "") : a,
            ),
          })),
        hint: (form) =>
          setState((s) => ({ ...s, hints: [...s.hints, at(form)] })),
        move: (form) => setState((s) => ({ ...s, index: at(form) })),
        finish: () => setState((s) => ({ ...s, done: true })),
      }}
    />
  );
}

export function PicturePracticeDemo() {
  const [sample, setSample] = useState(PICTURE_SAMPLES[0]!);
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-4 sm:p-6">
      <header className="flex flex-col gap-3">
        <p className="text-sm text-slate-700">Demo: nothing is saved</p>
        <nav aria-label="Samples" className="flex flex-wrap gap-2">
          {PICTURE_SAMPLES.map((s) => (
            <Button
              key={s.id}
              variant={s.id === sample.id ? "primary" : "secondary"}
              aria-pressed={s.id === sample.id}
              onClick={() => setSample(s)}
            >
              {s.stage}
              {s.language === "hi" ? " (हिंदी)" : ""}
            </Button>
          ))}
        </nav>
        <h1 lang={sample.language} className="text-2xl font-semibold">
          {sample.title}
        </h1>
      </header>
      <Attempt key={sample.id} sample={sample} />
    </main>
  );
}
