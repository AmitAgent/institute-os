"use client";
import { useActionState, useId, useRef } from "react";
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
import { IDLE_FORM_STATE } from "@/modules/organisation/form-state";
import { ClassCardLine, StudentCard, useRegisterCards } from "./student-card";

const m = messages.attendance;

type Option = { value: string; label: string };
type Status = "present" | "absent" | "late" | "leave";
const STATUSES: Status[] = ["present", "absent", "late", "leave"];

export function NativeSelect({
  label,
  hint,
  name,
  options,
  value,
  placeholder,
  error,
  required = true,
}: {
  label: string;
  hint?: string;
  name: string;
  options: Option[];
  value: string;
  placeholder?: string;
  error?: string;
  required?: boolean;
}) {
  const id = useId();
  const describedBy =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      <select
        id={id}
        name={name}
        required={required}
        defaultValue={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
      >
        {placeholder !== undefined ? (
          <option value="">{placeholder}</option>
        ) : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error ? (
        <p id={`${id}-error`} className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Pick a class or batch, a date and a session; the action opens (or finds) the register and goes to it. */
export function OpenSessionForm({
  action,
  groups,
  today,
}: {
  action: FormAction;
  groups: Option[];
  today: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.open}
      pendingLabel={m.opening}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <NativeSelect
            label={m.group}
            name="group"
            options={groups}
            placeholder={m.chooseGroup}
            value={fieldValue(
              state,
              "group",
              groups.length === 1 ? groups[0]!.value : "",
            )}
            error={fieldError(state, "group")}
          />
          <FormField
            label={m.date}
            name="date"
            type="date"
            required
            max={today}
            defaultValue={fieldValue(state, "date", today)}
            error={fieldError(state, "date")}
          />
          <FormField
            label={m.label}
            hint={m.labelHint}
            name="label"
            maxLength={40}
            defaultValue={fieldValue(state, "label", "Day")}
            error={fieldError(state, "label")}
          />
        </>
      )}
    </ActionForm>
  );
}

export type MarkingRow = {
  enrollmentId: string;
  fullName: string;
  admissionNumber: string | null;
  status: Status | null;
};

/**
 * The register: one card per student with four large choices, "mark everyone present", save draft and submit.
 * Mobile first: one column, 44 px targets, names wrap. The action checks everything again on the server.
 */
export function MarkingForm({
  action,
  sessionId,
  rows,
  cardsUrl,
}: {
  action: FormAction;
  sessionId: string;
  rows: MarkingRow[];
  /** Phase 68: where the student cards load from, after the register is on screen; none when the card is off. */
  cardsUrl?: string;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE_FORM_STATE);
  const cards = useRegisterCards(cardsUrl);
  const formRef = useRef<HTMLFormElement>(null);
  const markAllPresent = () => {
    formRef.current
      ?.querySelectorAll<HTMLInputElement>(
        'input[type="radio"][value="present"]',
      )
      .forEach((input) => {
        input.checked = true;
      });
  };
  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="sessionId" value={sessionId} />
      {state.status === "error" ? (
        <Alert variant="error">{state.message}</Alert>
      ) : null}
      {state.status === "success" ? (
        <Alert variant="success">{state.message}</Alert>
      ) : null}
      <ClassCardLine state={cards} />
      <div>
        <Button variant="secondary" onClick={markAllPresent}>
          {m.markAllPresent}
        </Button>
      </div>
      <ul className="flex flex-col gap-3">
        {rows.map((row) => {
          const typed =
            state.status === "error"
              ? state.values[`mark:${row.enrollmentId}`]
              : undefined;
          const current = (typed as Status | undefined) ?? row.status;
          return (
            <li
              key={row.enrollmentId}
              className="rounded-card border border-line bg-surface p-3 shadow-card"
            >
              <fieldset>
                <legend className="text-wrap-name font-medium">
                  {row.fullName}
                  {row.admissionNumber ? (
                    <span className="ml-2 text-sm font-normal text-ink-muted">
                      {row.admissionNumber}
                    </span>
                  ) : null}
                </legend>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {STATUSES.map((status) => (
                    <label
                      key={status}
                      className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-line-strong px-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:checked]:font-semibold"
                    >
                      <input
                        type="radio"
                        name={`mark:${row.enrollmentId}`}
                        value={status}
                        defaultChecked={current === status}
                        className="h-5 w-5"
                      />
                      {m.statuses[status]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <StudentCard
                state={cards}
                enrollmentId={row.enrollmentId}
                fullName={row.fullName}
              />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          name="intent"
          value="draft"
          variant="secondary"
          disabled={pending}
        >
          {pending ? m.saving : m.saveDraft}
        </Button>
        <Button
          type="submit"
          name="intent"
          value="submit"
          disabled={pending}
          onClick={(event) => {
            if (!window.confirm(m.submitConfirm)) event.preventDefault();
          }}
        >
          {pending ? m.submitting : m.submit}
        </Button>
      </div>
    </form>
  );
}

/** Correct one submitted mark: the student, the new mark and a reason. Owner only by default (the action checks). */
export function CorrectionForm({
  action,
  students,
  statuses,
}: {
  action: FormAction;
  students: Option[];
  statuses: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.correct}
      pendingLabel={m.correcting}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <NativeSelect
            label={m.correctStudent}
            name="recordId"
            options={students}
            placeholder={m.chooseStudent}
            value={fieldValue(state, "recordId", "")}
            error={fieldError(state, "recordId")}
          />
          <NativeSelect
            label={m.correctTo}
            name="status"
            options={statuses}
            placeholder={m.chooseStatus}
            value={fieldValue(state, "status", "")}
            error={fieldError(state, "status")}
          />
          <FormField
            label={m.reason}
            hint={m.reasonHint}
            name="reason"
            required
            minLength={3}
            maxLength={300}
            autoComplete="off"
            defaultValue={fieldValue(state, "reason", "")}
            error={fieldError(state, "reason")}
          />
        </>
      )}
    </ActionForm>
  );
}

/**
 * Phase 39: "Send WhatsApp to parents of absent students (N)" or one student's "Message parent". Asks first; the
 * server checks the permission, the scope, the mode and the register again, and never sends twice.
 */
export function AbsenceAlertForm({
  action,
  sessionId,
  enrollmentId,
  label,
  confirm,
  variant = "primary",
}: {
  action: FormAction;
  sessionId: string;
  enrollmentId?: string;
  label: string;
  confirm: string;
  variant?: "primary" | "secondary";
}) {
  const [state, formAction, pending] = useActionState(action, IDLE_FORM_STATE);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="sessionId" value={sessionId} />
      {enrollmentId ? (
        <input type="hidden" name="enrollmentId" value={enrollmentId} />
      ) : null}
      {state.status === "error" ? (
        <Alert variant="error">{state.message}</Alert>
      ) : null}
      {state.status === "success" ? (
        <Alert variant="success">{state.message}</Alert>
      ) : null}
      <div>
        <Button
          type="submit"
          variant={variant}
          disabled={pending}
          onClick={(event) => {
            if (!window.confirm(confirm)) event.preventDefault();
          }}
        >
          {pending ? m.alertsSending : label}
        </Button>
      </div>
    </form>
  );
}
