"use client";
import { Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";
import type { RoleAnswer } from "@/modules/assistant/role";

const m = messages.assistant.role;

export type RoleAskState =
  { ok: true; answer: RoleAnswer } | { ok: false; message: string };
export type RoleAskAction = (input: {
  question: string;
  previous: string | null;
  pathname: string;
}) => Promise<RoleAskState>;

type Turn = { question: string; result: RoleAskState | null };

/**
 * The teacher's and the student's assistant (Phase 91, ADR-0100): a button and a side panel. The conversation lives
 * only in this page; the previous question goes along for follow-ups. Answers are shown as plain text.
 */
export function RoleAssistant({
  audience,
  askAction,
}: {
  audience: "teacher" | "student";
  askAction: RoleAskAction;
}) {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [pending, start] = useTransition();
  const pathname = usePathname();
  const titleId = useId();
  const inputId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const close = () => {
    setOpen(false);
    openerRef.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      openerRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const ask = () => {
    const q = question.trim();
    if (!q || pending) return;
    const previous = turns.at(-1)?.question ?? null;
    setQuestion("");
    setTurns((t) => [...t, { question: q, result: null }]);
    start(async () => {
      let result: RoleAskState;
      try {
        result = await askAction({ question: q, previous, pathname });
      } catch {
        result = { ok: false, message: m.failed };
      }
      setTurns((t) => [...t.slice(0, -1), { question: q, result }]);
    });
  };

  const opener = (e: React.MouseEvent<HTMLButtonElement>) => {
    openerRef.current = e.currentTarget;
    setOpen(true);
  };
  return (
    <>
      <button
        type="button"
        onClick={opener}
        aria-expanded={open}
        className="hidden min-h-11 items-center gap-2 rounded-control border border-current px-3 text-sm font-medium whitespace-nowrap sm:inline-flex"
      >
        ✨ {m.open}
      </button>
      <button
        type="button"
        onClick={opener}
        aria-expanded={open}
        aria-label={m.open}
        className="inline-flex size-11 items-center justify-center rounded-control sm:hidden"
      >
        <Sparkles aria-hidden className="size-5" />
      </button>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        hidden={!open}
        className="fixed inset-0 z-40 text-ink"
      >
        <div
          className="absolute inset-0 bg-overlay"
          onClick={close}
          aria-hidden="true"
        />
        <div className="absolute inset-y-0 right-0 flex w-full flex-col bg-surface shadow-pop sm:w-[32rem]">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 id={titleId} className="text-lg font-semibold">
              {m.title[audience]}
            </h2>
            <button
              type="button"
              onClick={close}
              aria-label={m.close}
              className="flex h-11 w-11 items-center justify-center rounded-control text-xl hover:bg-sunken"
            >
              ✕
            </button>
          </div>
          <div
            className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-3"
            aria-live="polite"
          >
            {turns.length === 0 ? <p>{m.empty[audience]}</p> : null}
            {turns.map((t, i) => (
              <div key={i} className="flex flex-col gap-2">
                <p className="self-end rounded-card bg-sunken px-3 py-2">
                  {t.question}
                </p>
                {t.result === null ? (
                  <p className="text-ink-muted">{messages.assistant.asking}</p>
                ) : t.result.ok ? (
                  <AnswerView
                    answer={t.result.answer}
                    onLeave={() => setOpen(false)}
                  />
                ) : (
                  <Alert variant="warning">{t.result.message}</Alert>
                )}
              </div>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask();
            }}
            className="flex flex-col gap-2 border-t border-line px-4 py-3"
          >
            <label htmlFor={inputId} className="font-medium">
              {messages.assistant.label}
            </label>
            <textarea
              id={inputId}
              ref={inputRef}
              rows={2}
              maxLength={500}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  ask();
                }
              }}
              aria-describedby={hintId}
              className="w-full rounded-control border border-line-strong bg-surface px-3 py-2"
            />
            <p id={hintId} className="text-sm text-ink-muted">
              {m.hint[audience]}
            </p>
            <Button type="submit" disabled={pending || !question.trim()}>
              {pending ? messages.assistant.asking : messages.assistant.ask}
            </Button>
            <p className="text-xs text-ink-muted">{m.privacy}</p>
          </form>
        </div>
      </div>
    </>
  );
}

function AnswerView({
  answer,
  onLeave,
}: {
  answer: RoleAnswer;
  onLeave: () => void;
}) {
  if (answer.status !== "answer")
    return (
      <p lang={answer.language}>{m.fixed[answer.status][answer.language]}</p>
    );
  return (
    <div className="flex flex-col gap-1">
      <p className="whitespace-pre-wrap break-words">{answer.text}</p>
      <p className="text-sm text-ink-muted">{m.aiNote}</p>
      {answer.sources.length ? (
        <div className="flex flex-wrap items-center gap-x-3 text-sm">
          <span>{m.sources}:</span>
          {answer.sources.map((s) =>
            s.href ? (
              <Link
                key={s.label}
                href={s.href}
                onClick={onLeave}
                className="inline-flex min-h-11 items-center underline"
              >
                {s.label}
              </Link>
            ) : (
              <span key={s.label}>{s.label}</span>
            ),
          )}
        </div>
      ) : (
        <p className="text-sm text-ink-muted">{m.noSources}</p>
      )}
    </div>
  );
}
