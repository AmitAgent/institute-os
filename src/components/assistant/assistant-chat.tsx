"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { AbsenceAlertForm } from "@/components/attendance/attendance-forms";
import type { FormAction } from "@/components/organisation/action-form";
import { CreateTaskForm } from "@/components/tasks/task-forms";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import type {
  AssistantAnswer,
  AssistantPart,
  Cell,
} from "@/modules/assistant/answer";
import { quickQuestionsFor } from "./quick-questions";

const m = messages.assistant;
const att = messages.attendance;

type Option = { value: string; label: string };
export type AskState =
  | { status: "idle" }
  | { status: "answered"; question: string; answer: AssistantAnswer }
  | { status: "error"; question: string; message: string };
type Exchange = Exclude<AskState, { status: "idle" }>;

export type AssistantChatProps = {
  askAction: (previous: AskState, form: FormData) => Promise<AskState>;
  pickAction: (
    conversationId: string,
    token: string,
    label: string,
  ) => Promise<AskState>;
  requestAction: (question: string) => Promise<{ ok: boolean }>;
  alertAction: FormAction | null;
  /** The inline task form (Assistant page); in the panel a task opens the tasks page instead. */
  taskAction: FormAction | null;
  staff: Option[];
  branches: Option[];
  recent?: string[];
  compact?: boolean;
};

type SpeechResultEvent = {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
};
type Recognition = {
  lang: string;
  interimResults: boolean;
  onresult: ((e: SpeechResultEvent) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};

/** The browser's own speech-to-text, if it has one. Audio never reaches the institute's server or the model. */
function speechRecognition(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * The assistant's chat (Phases 48 and 52). Earlier questions stay on screen until the page is left; nothing is saved
 * here. The current path goes with each question so the server can tell which screen Sir is on (only its key reaches
 * the model). Proposed actions open the same forms as their own screens, which ask before saving.
 */
export function AssistantChat(props: AssistantChatProps) {
  const { askAction, pickAction, compact = false } = props;
  const pathname = usePathname();
  const router = useRouter();
  const [conversationId] = useState(() =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : "",
  );
  const [state, formAction, pending] = useActionState(askAction, {
    status: "idle",
  } as AskState);
  const [history, setHistory] = useState<Exchange[]>([]);
  const [picking, startPick] = useTransition();
  const [question, setQuestion] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  const record = (s: AskState) => {
    if (s.status === "idle") return;
    setHistory((h) => [s, ...h].slice(0, 20));
    if (s.status === "answered") {
      const auto = s.answer.parts.find((p) => p.go?.auto);
      if (auto?.go) router.push(auto.go.href);
    }
  };
  useEffect(() => {
    if (state.status !== "idle") {
      record(state);
      setQuestion("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const ask = (text: string) => {
    setQuestion(text);
    requestAnimationFrame(() => formRef.current?.requestSubmit());
  };
  const pick = (token: string, label: string) =>
    startPick(async () =>
      record(await pickAction(conversationId, token, label)),
    );

  return (
    <div className="flex flex-col gap-4">
      <form ref={formRef} action={formAction} className="flex flex-col gap-2">
        <input type="hidden" name="pathname" value={pathname} />
        <input type="hidden" name="conversationId" value={conversationId} />
        <label className="flex flex-col gap-1">
          <span className="font-medium">{m.label}</span>
          <textarea
            name="question"
            rows={compact ? 2 : 3}
            maxLength={500}
            required
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                formRef.current?.requestSubmit();
              }
            }}
            className="rounded-card border border-line p-3 text-base"
          />
          {!compact ? (
            <span className="text-sm text-ink-muted">{m.hint}</span>
          ) : null}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending || picking}>
            {pending || picking ? m.asking : m.ask}
          </Button>
          <VoiceButton onText={(text) => setQuestion(text)} />
        </div>
      </form>
      <QuickQuestions
        pathname={pathname}
        recent={props.recent ?? []}
        onAsk={ask}
        disabled={pending || picking}
      />
      <ol className="flex flex-col gap-4" aria-live="polite">
        {history.map((x, i) => (
          <li
            key={history.length - i}
            className="flex flex-col gap-2 rounded-card border border-line p-3"
          >
            <p className="text-sm text-ink-muted">
              {m.you}: <span className="text-wrap-name">{x.question}</span>
            </p>
            {x.status === "error" ? (
              <Alert variant="warning">{x.message}</Alert>
            ) : (
              <AnswerView
                answer={x.answer}
                question={x.question}
                props={props}
                onAsk={ask}
                onPick={pick}
              />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function VoiceButton({ onText }: { onText: (text: string) => void }) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [lang, setLang] = useState("hi-IN");
  const ref = useRef<Recognition | null>(null);
  useEffect(() => setSupported(speechRecognition() !== null), []);
  if (!supported) return null;
  const start = () => {
    const Speech = speechRecognition();
    if (!Speech) return;
    const r = new Speech();
    r.lang = lang;
    r.interimResults = false;
    r.onresult = (e) => {
      const said = Array.from(e.results)
        .map((x) => x[0]?.transcript ?? "")
        .join(" ")
        .trim();
      if (said) onText(said.slice(0, 500));
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    ref.current = r;
    setListening(true);
    r.start();
  };
  return (
    <span className="flex items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        onClick={() => (listening ? ref.current?.stop() : start())}
        aria-pressed={listening}
        title={m.voiceHint}
      >
        {listening ? m.voiceListening : `🎤 ${m.voice}`}
      </Button>
      <label className="flex items-center gap-1 text-sm">
        <span className="sr-only">{m.voiceLanguage}</span>
        <select
          value={lang}
          onChange={(e) => setLang(e.target.value)}
          className="min-h-11 rounded-control border border-line-strong px-2"
        >
          <option value="hi-IN">हिंदी</option>
          <option value="en-IN">English</option>
        </select>
      </label>
    </span>
  );
}

function QuickQuestions({
  pathname,
  recent,
  onAsk,
  disabled,
}: {
  pathname: string;
  recent: string[];
  onAsk: (q: string) => void;
  disabled: boolean;
}) {
  const chips = quickQuestionsFor(pathname);
  const chip = (q: string) => (
    <li key={q}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onAsk(q)}
        className="min-h-11 rounded-full border border-line-strong px-3 text-sm hover:bg-sunken disabled:opacity-50"
      >
        {q}
      </button>
    </li>
  );
  return (
    <div className="flex flex-col gap-2">
      <h3 className="sr-only">{m.quick}</h3>
      <ul className="flex flex-wrap gap-2">{chips.map(chip)}</ul>
      {recent.length ? (
        <details>
          <summary className="cursor-pointer text-sm">{m.recent}</summary>
          <ul className="mt-2 flex flex-wrap gap-2">{recent.map(chip)}</ul>
        </details>
      ) : null}
    </div>
  );
}

function CellView({ cell }: { cell: Cell }) {
  if (typeof cell === "string") return <>{cell}</>;
  if (cell.tel)
    return (
      <a href={`tel:${cell.tel}`} className="whitespace-nowrap underline">
        📞 {cell.text}
      </a>
    );
  if (cell.href)
    return (
      <Link href={cell.href} className="underline">
        {cell.text}
      </Link>
    );
  return <>{cell.text}</>;
}

function AnswerView({
  answer,
  question,
  props,
  onAsk,
  onPick,
}: {
  answer: AssistantAnswer;
  question: string;
  props: AssistantChatProps;
  onAsk: (q: string) => void;
  onPick: (token: string, label: string) => void;
}) {
  const [requested, setRequested] = useState(false);
  return (
    <div lang={answer.language} className="flex flex-col gap-3">
      {answer.parts.map((p, i) => (
        <PartView key={i} part={p} props={props} onPick={onPick} />
      ))}
      {answer.summary ? (
        <aside className="rounded-card border border-dashed border-line bg-sunken p-3 text-sm">
          <p className="font-medium">{m.aiSummary}</p>
          <p>{answer.summary}</p>
        </aside>
      ) : null}
      {answer.status === "unknown" && answer.examples.length ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">{m.examplesHeading}</p>
          <ul className="flex flex-wrap gap-2">
            {answer.examples.map((q) => (
              <li key={q}>
                <button
                  type="button"
                  onClick={() => onAsk(q)}
                  className="min-h-11 rounded-full border border-line-strong px-3 text-sm hover:bg-sunken"
                >
                  {q}
                </button>
              </li>
            ))}
          </ul>
          {answer.canRequest ? (
            requested ? (
              <p className="text-sm">{m.requested}</p>
            ) : (
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={async () =>
                    setRequested((await props.requestAction(question)).ok)
                  }
                >
                  {m.requestQuestion}
                </Button>
              </div>
            )
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PartView({
  part,
  props,
  onPick,
}: {
  part: AssistantPart;
  props: AssistantChatProps;
  onPick: (token: string, label: string) => void;
}) {
  const p = part.proposal;
  const table = part.table;
  return (
    <section className="flex flex-col gap-2">
      {part.title ? (
        <h3 className="text-lg font-semibold">{part.title}</h3>
      ) : null}
      {part.status === "refused" ? (
        <Alert variant="info">{part.lines.join(" ")}</Alert>
      ) : (
        part.lines.map((line, i) => <p key={i}>{line}</p>)
      )}
      {part.picks.length ? (
        <ul className="flex flex-col gap-2" aria-label={m.pickHeading}>
          {part.picks.map((x) => (
            <li key={x.token}>
              <button
                type="button"
                onClick={() => onPick(x.token, x.label)}
                className="min-h-11 w-full rounded-control border border-line-strong px-3 text-left hover:bg-sunken"
              >
                {x.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {part.sections.map((s) => (
        <div key={s.heading}>
          <h4 className="font-medium">{s.heading}</h4>
          {s.lines.every((l) => /^(\d+\.|-) /.test(l)) ? (
            <ul className="list-disc pl-6">
              {s.lines.map((l) => (
                <li key={l}>{l.replace(/^(\d+\.|-) /, "")}</li>
              ))}
            </ul>
          ) : (
            s.lines.map((l) => <p key={l}>{l}</p>)
          )}
        </div>
      ))}
      {table ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-max border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-line-strong">
                {table.columns.map((c) => (
                  <th key={c} scope="col" className="px-2 py-1 font-semibold">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, i) => (
                <tr key={i} className="border-b border-line">
                  {row.map((cell, j) => (
                    <td key={j} className="px-2 py-1 align-top">
                      <CellView cell={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {table.total > table.rows.length && part.source ? (
            <Link
              href={part.source.href}
              className="inline-flex min-h-11 items-center text-sm font-medium text-brand underline underline-offset-4"
            >
              {m.showAll.replace("{total}", String(table.total))}
            </Link>
          ) : null}
        </div>
      ) : null}
      {part.missing.length ? (
        <p className="text-sm font-medium">
          {m.stillNeeded.replace("{fields}", part.missing.join(", "))}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {part.go ? (
          <Link
            href={part.go.href}
            className="inline-flex min-h-11 items-center rounded-control bg-brand px-4 font-medium text-on-brand"
          >
            {part.go.label} →
          </Link>
        ) : null}
        {part.source ? (
          <Link
            href={part.source.href}
            className="inline-flex min-h-11 items-center text-sm font-medium text-brand underline underline-offset-4"
          >
            {part.source.label}
          </Link>
        ) : null}
        {part.more.map((l) => (
          <a
            key={l.href}
            href={l.href}
            className="inline-flex min-h-11 items-center text-sm font-medium text-brand underline underline-offset-4"
          >
            {l.label}
          </a>
        ))}
      </div>
      {p?.kind === "absenceAlert" && props.alertAction ? (
        <section className="flex flex-col gap-2 border-t border-line pt-3">
          <h4 className="font-semibold">{m.confirmHeading}</h4>
          <AbsenceAlertForm
            action={props.alertAction}
            sessionId={p.sessionId}
            label={att.alertsSendAll.replace("{count}", String(p.absent))}
            confirm={fill(att.alertsConfirm, { count: p.absent })}
          />
        </section>
      ) : null}
      {p?.kind === "task" ? (
        props.taskAction ? (
          <section className="flex flex-col gap-2 border-t border-line pt-3">
            <h4 className="font-semibold">{m.taskHeading}</h4>
            <CreateTaskForm
              action={props.taskAction}
              staff={props.staff}
              branches={props.branches}
              initial={{ title: p.title, dueOn: p.dueOn ?? "" }}
            />
          </section>
        ) : (
          <Link
            href={`/admin/tasks?${new URLSearchParams({ title: p.title, ...(p.dueOn ? { due: p.dueOn } : {}) })}`}
            className="inline-flex min-h-11 items-center self-start rounded-control bg-brand px-4 font-medium text-on-brand"
          >
            {m.openTaskForm} →
          </Link>
        )
      ) : null}
    </section>
  );
}
