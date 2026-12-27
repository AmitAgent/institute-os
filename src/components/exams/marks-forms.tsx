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
import { IDLE_FORM_STATE } from "@/modules/organisation/form-state";

const m = messages.exams;

export type MarksRow = {
  enrollmentId: string;
  fullName: string;
  admissionNumber: string | null;
  absent: boolean;
  marks: string;
};

/**
 * Marks entry, mobile first: one card per student with a number box (decimal keypad) and a large "Absent" tick.
 * Empty means not entered yet; absent is not zero. Save draft, and (once 22B.1 is in) submit. The server checks
 * everything again.
 */
export function MarksEntryForm({
  action,
  sheetId,
  maxMarks,
  rows,
  allowSubmit,
}: {
  action: FormAction;
  sheetId: string;
  maxMarks: string;
  rows: MarksRow[];
  allowSubmit: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE_FORM_STATE);
  const typed = (key: string) =>
    state.status === "error" ? state.values[key] : undefined;
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="sheetId" value={sheetId} />
      {state.status === "error" ? (
        <Alert variant="error">{state.message}</Alert>
      ) : null}
      {state.status === "success" ? (
        <Alert variant="success">{state.message}</Alert>
      ) : null}
      <p className="text-ink-muted">{m.marksHint}</p>
      <ul className="flex flex-col gap-3">
        {rows.map((row) => {
          const marksKey = `marks:${row.enrollmentId}`;
          const absentKey = `absent:${row.enrollmentId}`;
          const absent =
            state.status === "error"
              ? state.values[absentKey] === "on"
              : row.absent;
          return (
            <li
              key={row.enrollmentId}
              className="flex flex-col gap-2 rounded-control border border-line p-3 bg-surface"
            >
              <span className="text-wrap-name font-medium">
                {row.fullName}
                {row.admissionNumber ? (
                  <span className="ml-2 text-sm font-normal text-ink-muted">
                    {row.admissionNumber}
                  </span>
                ) : null}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2">
                  <span className="sr-only">
                    {m.marks} {row.fullName}
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    name={marksKey}
                    defaultValue={typed(marksKey) ?? row.marks}
                    pattern="\d{1,4}(\.\d{1,2})?"
                    autoComplete="off"
                    className="min-h-11 w-28 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
                  />
                  <span className="text-ink-muted">
                    / {String(Number(maxMarks))}
                  </span>
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-line-strong px-3 has-[:checked]:border-warning-line has-[:checked]:bg-warning-soft">
                  <input
                    type="checkbox"
                    name={absentKey}
                    defaultChecked={absent}
                    className="h-5 w-5"
                  />
                  {m.absent}
                </label>
              </div>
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
          {pending ? m.savingMarks : m.saveMarks}
        </Button>
        {allowSubmit ? (
          <Button
            type="submit"
            name="intent"
            value="submit"
            disabled={pending}
            onClick={(event) => {
              if (!window.confirm(m.submitHint)) event.preventDefault();
            }}
          >
            {pending ? m.submittingMarks : m.submitMarks}
          </Button>
        ) : null}
      </div>
      {allowSubmit ? (
        <p className="text-sm text-ink-muted">{m.submitHint}</p>
      ) : null}
    </form>
  );
}

/** Correct one mark after submission: the student, the new marks (or absent) and a reason. The action checks who. */
export function MarkCorrectionForm({
  action,
  students,
}: {
  action: FormAction;
  students: { value: string; label: string }[];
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
            label={m.correctionStudent}
            name="markId"
            options={students}
            placeholder={m.choose}
            value={fieldValue(state, "markId", "")}
            error={fieldError(state, "markId")}
          />
          <FormField
            label={m.correctionMarks}
            hint={m.correctionMarksHint}
            name="marks"
            inputMode="decimal"
            required={false}
            defaultValue={fieldValue(state, "marks", "")}
            error={fieldError(state, "marks")}
          />
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              name="absent"
              defaultChecked={fieldValue(state, "absent", "") === "on"}
              className="h-5 w-5"
            />
            {m.absent}
          </label>
          <FormField
            label={m.correctionReason}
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
