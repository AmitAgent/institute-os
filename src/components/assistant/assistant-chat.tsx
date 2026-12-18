"use client";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { AbsenceAlertForm } from "@/components/attendance/attendance-forms";
import type { FormAction } from "@/components/organisation/action-form";
import { CreateTaskForm } from "@/components/tasks/task-forms";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";
import type { AssistantAnswer } from "@/modules/assistant/tools";

const m = messages.assistant;
const att = messages.attendance;

type Option = { value: string; label: string };
type AskState =
  | { status: "idle" }
  | { status: "answered"; question: string; answer: AssistantAnswer }
  | { status: "error"; question: string; message: string };
type Exchange = Exclude<AskState, { status: "idle" }>;

/**
 * The assistant's chat (Phase 48). Earlier questions stay on screen until the page is left; nothing is saved. Proposed
 * actions use the same forms as their own screens, which ask before sending and check everything again on the server.
 */
export function AssistantChat({
  askAction,
  alertAction,
  taskAction,
  staff,
  branches,
}: {
  askAction: (previous: AskState, form: FormData) => Promise<AskState>;
  alertAction: FormAction;
  taskAction: FormAction | null;
  staff: Option[];
  branches: Option[];
}) {
  const [state, formAction, pending] = useActionState(askAction, {
    status: "idle",
  } as AskState);
  const [history, setHistory] = useState<Exchange[]>([]);
  useEffect(() => {
    if (state.status !== "idle") setHistory((h) => [state, ...h].slice(0, 20));
  }, [state]);
  return (
    <div className="flex flex-col gap-6">
      <form action={formAction} className="flex flex-col gap-2">
        <label className="flex flex-col gap-1">
          <span className="font-medium">{m.label}</span>
          <textarea
            name="question"
            rows={2}
            maxLength={500}
            required
            className="rounded-md border border-slate-400 p-3"
          />
          <span className="text-sm text-slate-700">{m.hint}</span>
        </label>
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? m.asking : m.ask}
          </Button>
        </div>
      </form>
      <ol className="flex flex-col gap-4" aria-live="polite">
        {history.map((x, i) => (
          <li
            key={history.length - i}
            className="flex flex-col gap-2 rounded-md border border-slate-300 p-4"
          >
            <p className="text-sm text-slate-700">
              {m.you}: <span className="text-wrap-name">{x.question}</span>
            </p>
            {x.status === "error" ? (
              <Alert variant="warning">{x.message}</Alert>
            ) : (
              <AnswerView
                answer={x.answer}
                alertAction={alertAction}
                taskAction={taskAction}
                staff={staff}
                branches={branches}
              />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function AnswerView({
  answer,
  alertAction,
  taskAction,
  staff,
  branches,
}: {
  answer: AssistantAnswer;
  alertAction: FormAction;
  taskAction: FormAction | null;
  staff: Option[];
  branches: Option[];
}) {
  const p = answer.proposal;
  return (
    <div lang={answer.language} className="flex flex-col gap-2">
      {answer.title ? (
        <h2 className="text-lg font-semibold">{answer.title}</h2>
      ) : null}
      {answer.status === "refused" ? (
        <Alert variant="info">{answer.lines.join(" ")}</Alert>
      ) : (
        answer.lines.map((line, i) => <p key={i}>{line}</p>)
      )}
      {answer.rows.length > 0 ? (
        <ul className="list-disc pl-6">
          {answer.rows.map((row, i) => (
            <li key={i} className="text-wrap-name">
              {row}
            </li>
          ))}
        </ul>
      ) : null}
      {answer.link ? (
        <Link
          href={answer.link.href}
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {answer.link.label}
        </Link>
      ) : null}
      {p?.kind === "absenceAlert" ? (
        <section className="flex flex-col gap-2 border-t border-slate-300 pt-3">
          <h3 className="font-semibold">{m.confirmHeading}</h3>
          <AbsenceAlertForm
            action={alertAction}
            sessionId={p.sessionId}
            label={att.alertsSendAll.replace("{count}", String(p.absent))}
            confirm={att.alertsConfirm.replace("{count}", String(p.absent))}
          />
        </section>
      ) : null}
      {p?.kind === "task" && taskAction ? (
        <section className="flex flex-col gap-2 border-t border-slate-300 pt-3">
          <h3 className="font-semibold">{m.taskHeading}</h3>
          <CreateTaskForm
            action={taskAction}
            staff={staff}
            branches={branches}
            initial={{ title: p.title, dueOn: p.dueOn ?? "" }}
          />
        </section>
      ) : null}
    </div>
  );
}
