"use client";
import { useId } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.coaching;

type Option = { value: string; label: string };

/**
 * Add an enrollment to a batch, or move it from one batch to another. One form for both: when `fromBatchId` is given
 * the form moves (and sends the chosen batch as `toBatchId`), otherwise it adds (and sends `batchId`). The reason is
 * optional. The server action does all the checking; the seat counts in the labels are only a hint.
 */
export function BatchChoiceForm({
  action,
  enrollmentId,
  fromBatchId,
  batches,
  chosen = "",
}: {
  action: FormAction;
  enrollmentId: string;
  fromBatchId?: string;
  batches: Option[];
  /** Phase 52: the batch the assistant picked, if it is one of the choices. */
  chosen?: string;
}) {
  const selectId = useId();
  const moving = fromBatchId !== undefined;
  const name = moving ? "toBatchId" : "batchId";
  return (
    <ActionForm
      action={action}
      submitLabel={moving ? m.batchMoveButton : m.batchAddButton}
      pendingLabel={m.batchSaving}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="enrollmentId" value={enrollmentId} />
          {moving ? (
            <input type="hidden" name="fromBatchId" value={fromBatchId} />
          ) : null}
          <div className="flex flex-col gap-1">
            <label
              htmlFor={selectId}
              className="text-sm font-medium text-slate-900"
            >
              {moving ? m.batchMoveChoose : m.batchChoose}
            </label>
            <select
              id={selectId}
              name={name}
              required
              defaultValue={fieldValue(
                state,
                name,
                batches.some((b) => b.value === chosen) ? chosen : "",
              )}
              aria-invalid={fieldError(state, name) ? true : undefined}
              className="min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
            >
              <option value="">…</option>
              {batches.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {fieldError(state, name) ? (
              <p className="text-sm font-medium text-red-800">
                {fieldError(state, name)}
              </p>
            ) : null}
          </div>
          <FormField
            label={m.batchReason}
            hint={m.batchReasonHint}
            name="reason"
            autoComplete="off"
            maxLength={500}
            defaultValue={fieldValue(state, "reason", "")}
            error={fieldError(state, "reason")}
          />
        </>
      )}
    </ActionForm>
  );
}
