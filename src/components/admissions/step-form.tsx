"use client";
import { useId } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";

type Option = { value: string; label: string };

/**
 * One small form for one step of the admissions workflow (submit, approve, reject, withdraw, activate, choose a
 * branch and program, mark a document, change an enrollment's status...). It sends hidden ids, an optional choice
 * and an optional reason to a server action, which does all the checking. It shows no data of its own.
 */
export function StepForm({
  action,
  hidden,
  submitLabel,
  pendingLabel,
  variant = "primary",
  choice,
  reason,
  hint,
}: {
  action: FormAction;
  hidden: Record<string, string>;
  submitLabel: string;
  pendingLabel: string;
  variant?: "primary" | "secondary" | "danger";
  choice?: {
    name: string;
    label: string;
    options: Option[];
    value?: string;
    placeholder?: string;
  };
  reason?: { label: string; hint: string };
  hint?: string;
}) {
  const selectId = useId();
  return (
    <ActionForm
      action={action}
      submitLabel={submitLabel}
      pendingLabel={pendingLabel}
      variant={variant}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          {hint ? <p className="text-sm text-slate-700">{hint}</p> : null}
          {Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          {choice ? (
            <div className="flex flex-col gap-1">
              <label
                htmlFor={selectId}
                className="text-sm font-medium text-slate-900"
              >
                {choice.label}
              </label>
              <select
                id={selectId}
                name={choice.name}
                required
                defaultValue={fieldValue(
                  state,
                  choice.name,
                  choice.value ?? "",
                )}
                aria-invalid={fieldError(state, choice.name) ? true : undefined}
                className="min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
              >
                {choice.placeholder ? (
                  <option value="">{choice.placeholder}</option>
                ) : null}
                {choice.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {fieldError(state, choice.name) ? (
                <p className="text-sm font-medium text-red-800">
                  {fieldError(state, choice.name)}
                </p>
              ) : null}
            </div>
          ) : null}
          {reason ? (
            <FormField
              label={reason.label}
              hint={reason.hint}
              name="reason"
              autoComplete="off"
              required
              minLength={3}
              maxLength={200}
              defaultValue={fieldValue(state, "reason", "")}
              error={fieldError(state, "reason")}
            />
          ) : null}
        </>
      )}
    </ActionForm>
  );
}
