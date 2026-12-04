"use client";
import { useActionState, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  IDLE_FORM_STATE,
  type FormState,
} from "@/modules/organisation/form-state";

export type FormAction = (
  state: FormState,
  formData: FormData,
) => Promise<FormState>;

/**
 * A form that calls a server action and shows its outcome. The action does all the checking (session,
 * membership, permission, branch scope); this component only displays the result. Children may be a function
 * of the latest state, so fields can show their own error and keep what the person typed.
 */
export function ActionForm({
  action,
  submitLabel,
  pendingLabel,
  variant = "primary",
  className = "flex flex-col gap-4",
  children,
}: {
  action: FormAction;
  submitLabel: string;
  pendingLabel: string;
  variant?: "primary" | "secondary" | "danger";
  className?: string;
  children?: ReactNode | ((state: FormState) => ReactNode);
}) {
  const [state, formAction, pending] = useActionState(action, IDLE_FORM_STATE);
  return (
    <form action={formAction} className={className}>
      {state.status === "error" ? (
        <Alert variant="error">{state.message}</Alert>
      ) : null}
      {state.status === "success" ? (
        <Alert variant="success">{state.message}</Alert>
      ) : null}
      {typeof children === "function" ? children(state) : children}
      <Button type="submit" variant={variant} disabled={pending}>
        {pending ? pendingLabel : submitLabel}
      </Button>
    </form>
  );
}

/** The error to show beside a field, if the last submit named it. */
export function fieldError(state: FormState, name: string) {
  return state.status === "error" ? state.fieldErrors[name] : undefined;
}

/** What to show in a field: what the person just typed if the submit failed, otherwise the saved value. */
export function fieldValue(state: FormState, name: string, saved: string) {
  return state.status === "error" ? (state.values[name] ?? saved) : saved;
}
