"use client";
import { useId, type ReactNode } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import type { FormState } from "@/modules/organisation/form-state";

/** One field of a super admin form, as plain data, so pages stay on the server. */
export type Field = {
  name: string;
  label: string;
  hint?: string;
  saved?: string;
  required?: boolean;
} & (
  | {
      type?: "text" | "date" | "tel" | "email" | "password";
      maxLength?: number;
    }
  | { type: "number"; min?: number; max?: number }
  | { type: "textarea"; maxLength: number }
  | { type: "checkbox" }
  | { type: "select"; options: { value: string; label: string }[] }
);

function OneField({ field, state }: { field: Field; state: FormState }) {
  const id = useId();
  const { name, label, hint, required } = field;
  const error = fieldError(state, name);
  const value = fieldValue(state, name, field.saved ?? "");
  if (field.type === "checkbox")
    return (
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          name={name}
          value="yes"
          required={required}
          defaultChecked={value === "yes"}
        />
        {label}
      </label>
    );
  if (field.type === "textarea" || field.type === "select") {
    const shared = {
      id,
      name,
      required,
      defaultValue: value,
      "aria-invalid": Boolean(error),
      "aria-describedby": hint || error ? `${id}-help` : undefined,
      className:
        "min-h-11 w-full rounded-control border border-line-strong px-3 py-2",
    };
    return (
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        {field.type === "textarea" ? (
          <textarea {...shared} rows={3} maxLength={field.maxLength} />
        ) : (
          <select {...shared} key={value}>
            {field.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {hint || error ? (
          <p
            id={`${id}-help`}
            className={
              error
                ? "text-sm font-medium text-danger"
                : "text-sm text-ink-muted"
            }
          >
            {error ?? hint}
          </p>
        ) : null}
      </div>
    );
  }
  const { saved: _, ...input } = field;
  void _;
  return <FormField {...input} defaultValue={value} error={error} />;
}

export function FieldsForm({
  action,
  fields,
  hidden = {},
  submitLabel,
  pendingLabel,
  variant,
  children,
}: {
  action: FormAction;
  fields: Field[];
  hidden?: Record<string, string>;
  submitLabel: string;
  pendingLabel: string;
  variant?: "primary" | "secondary" | "danger";
  children?: ReactNode;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={submitLabel}
      pendingLabel={pendingLabel}
      variant={variant}
    >
      {(state) => (
        <>
          {Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          {fields.map((field) => (
            <OneField key={field.name} field={field} state={state} />
          ))}
          {children}
        </>
      )}
    </ActionForm>
  );
}
