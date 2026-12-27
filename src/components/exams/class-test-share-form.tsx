"use client";
import { useActionState } from "react";
import { NativeSelect } from "@/components/attendance/attendance-forms";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import type { SharePreview } from "@/modules/examinations/class-test-shares";

const m = messages.classTestShare;
type Option = { value: string; label: string };

export type ClassTestShareState =
  | { step: "choose"; who?: string; error?: string }
  | { step: "preview"; who: string; preview: SharePreview }
  | { step: "done"; message: string };

type ShareAction = (
  state: ClassTestShareState,
  form: FormData,
) => Promise<ClassTestShareState>;

const mark = (s: { absent: boolean; marks: string | null }) =>
  s.absent ? messages.exams.absent : String(Number(s.marks));

/** Why some or all of a child's guardians get no message, in plain words. */
const reasonsOf = (skipped: string[]) =>
  [...new Set(skipped.length ? skipped : ["no_recipient"])]
    .map((r) => messages.results.reasons[r] ?? r)
    .join(", ");

function Preview({ preview }: { preview: SharePreview }) {
  const of = (...states: string[]) =>
    preview.students.filter((s) => states.includes(s.state));
  const fresh = of("new");
  const already = of("already");
  const leftOut = of("withdrawn", "hidden");
  return (
    <>
      <h3 className="text-lg font-semibold">{m.previewHeading}</h3>
      {fresh.length ? (
        <div>
          <p className="font-medium">
            {m.willShare}: {fresh.length}
          </p>
          <ul className="flex flex-col gap-1">
            {fresh.map((s) => (
              <li key={s.enrollmentId} className="text-wrap-name">
                {s.fullName}: <strong>{mark(s)}</strong> ·{" "}
                <span className="text-sm text-ink-muted">
                  {s.messages
                    ? m.messageCount.replace("{count}", String(s.messages))
                    : m.noMessage}
                  {s.skipped.length || !s.messages
                    ? ` (${reasonsOf(s.skipped)})`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p>{m.nothingNew}</p>
      )}
      {already.length ? (
        <p className="text-wrap-name text-ink-muted">
          {m.already}: {already.map((s) => s.fullName).join(", ")}
        </p>
      ) : null}
      {leftOut.length ? (
        <p className="text-wrap-name text-ink-muted">
          {m.leftOut}:{" "}
          {leftOut
            .map(
              (s) =>
                `${s.fullName} (${s.state === "hidden" ? m.hiddenState : m.withdrawnState})`,
            )
            .join(", ")}
        </p>
      ) : null}
      {fresh.length && preview.noWhatsAppAccount ? (
        <Alert variant="warning">{m.noWhatsAppAccount}</Alert>
      ) : null}
      {fresh.length &&
      (preview.counts.messages > 0 || !preview.noWhatsAppAccount) ? (
        <Alert variant="info">
          {m.messagesNote.replace("{count}", String(preview.counts.messages))}
        </Alert>
      ) : null}
    </>
  );
}

/** Choose one student or everyone, check the preview, then share. The server works everything out again. */
export function ClassTestShareForm({
  action,
  sheetId,
  students,
}: {
  action: ShareAction;
  sheetId: string;
  students: Option[];
}) {
  const [state, formAction, pending] = useActionState(action, {
    step: "choose",
  });
  if (state.step === "done")
    return <Alert variant="success">{state.message}</Alert>;
  if (state.step === "preview")
    return (
      <form action={formAction} className="flex flex-col gap-4">
        <input type="hidden" name="sheetId" value={sheetId} />
        <input type="hidden" name="who" value={state.who} />
        <input
          type="hidden"
          name="fingerprint"
          value={state.preview.fingerprint}
        />
        <Preview preview={state.preview} />
        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            name="intent"
            value="confirm"
            disabled={pending || state.preview.counts.share === 0}
          >
            {pending ? m.working : m.confirm}
          </Button>
          <Button
            type="submit"
            name="intent"
            value="back"
            variant="secondary"
            disabled={pending}
          >
            {m.back}
          </Button>
        </div>
      </form>
    );
  return (
    <form action={formAction} className="flex max-w-xl flex-col gap-4">
      {state.error ? <Alert variant="error">{state.error}</Alert> : null}
      <input type="hidden" name="sheetId" value={sheetId} />
      <NativeSelect
        label={m.who}
        name="who"
        options={[
          {
            value: "all",
            label: fill(m.whole, { count: students.length }),
          },
          ...students,
        ]}
        value={state.who ?? "all"}
      />
      <Button
        type="submit"
        name="intent"
        value="preview"
        className="self-start"
        disabled={pending}
      >
        {pending ? m.working : m.preview}
      </Button>
    </form>
  );
}

/** The owner's or principal's withdrawal: the whole test or one student, with a reason. */
export function WithdrawClassTestForm({
  action,
  sheetId,
  students,
}: {
  action: FormAction;
  sheetId: string;
  students: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.withdraw}
      pendingLabel={m.working}
      variant="danger"
      className="flex max-w-xl flex-col items-start gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="sheetId" value={sheetId} />
          <NativeSelect
            label={m.withdrawWho}
            name="who"
            options={[{ value: "all", label: m.withdrawAll }, ...students]}
            value={fieldValue(state, "who", "all")}
          />
          <FormField
            label={m.withdrawReason}
            name="reason"
            required
            minLength={3}
            maxLength={300}
            defaultValue={fieldValue(state, "reason", "")}
            error={fieldError(state, "reason")}
          />
        </>
      )}
    </ActionForm>
  );
}
