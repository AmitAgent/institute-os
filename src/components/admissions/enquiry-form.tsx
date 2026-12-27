"use client";
import Link from "next/link";
import { useActionState, useId } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { HONEYPOT_FIELD } from "@/modules/admissions/constants";
import {
  IDLE_ENQUIRY_STATE,
  type EnquiryFormState,
} from "@/modules/admissions/form-state";

const m = messages.admissions;

const controlClass =
  "min-h-11 w-full rounded-control border bg-surface px-3 py-2 text-base text-ink";

type Option = { code: string; name: string };

type Action = (
  state: EnquiryFormState,
  formData: FormData,
) => Promise<EnquiryFormState>;

const errorOf = (state: EnquiryFormState, name: string) =>
  state.status === "error" ? state.fieldErrors[name] : undefined;
const valueOf = (state: EnquiryFormState, name: string) =>
  state.status === "error" ? (state.values[name] ?? "") : "";

function Select({
  name,
  label,
  options,
  state,
}: {
  name: string;
  label: string;
  options: Option[];
  state: EnquiryFormState;
}) {
  const id = useId();
  const error = errorOf(state, name);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <select
        id={id}
        name={name}
        defaultValue={valueOf(state, name)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`${controlClass} ${error ? "border-danger-line" : "border-line-strong"}`}
      >
        <option value="">{m.noPreference}</option>
        {options.map((option) => (
          <option key={option.code} value={option.code}>
            {option.name}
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

/**
 * The public enquiry form (Phase 09). The server action does all the checking; this only shows the result. The
 * consent wording is passed in by the page so what the family reads is exactly what the server stores. A hidden
 * trap field catches scripts: people never see it or tab to it.
 */
export function EnquiryForm({
  action,
  programs,
  branches,
  consentNotice,
}: {
  action: Action;
  programs: Option[];
  branches: Option[];
  consentNotice: string;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    IDLE_ENQUIRY_STATE,
  );
  const messageId = useId();
  const consentId = useId();
  const messageError = errorOf(state, "message");
  const consentError = errorOf(state, "consent");

  if (state.status === "success") {
    return (
      <div className="flex max-w-2xl flex-col gap-4">
        <Alert variant="success" title={m.successTitle}>
          {m.successBody}
        </Alert>
        <Link
          href="/admissions"
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {m.backToAdmissions}
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex max-w-2xl flex-col gap-5">
      {state.status === "error" ? (
        <Alert variant="error">{state.message}</Alert>
      ) : null}

      <FormField
        label={m.childName}
        name="childName"
        required
        maxLength={100}
        autoComplete="off"
        defaultValue={valueOf(state, "childName")}
        error={errorOf(state, "childName")}
      />
      <FormField
        label={m.guardianName}
        name="guardianName"
        required
        maxLength={100}
        autoComplete="name"
        defaultValue={valueOf(state, "guardianName")}
        error={errorOf(state, "guardianName")}
      />
      <FormField
        label={m.phone}
        hint={m.phoneHint}
        name="phone"
        type="tel"
        inputMode="tel"
        required
        maxLength={20}
        autoComplete="tel"
        defaultValue={valueOf(state, "phone")}
        error={errorOf(state, "phone")}
      />
      {programs.length > 0 ? (
        <Select
          name="programCode"
          label={m.programLabel}
          options={programs}
          state={state}
        />
      ) : null}
      {branches.length > 0 ? (
        <Select
          name="branchCode"
          label={m.branchLabel}
          options={branches}
          state={state}
        />
      ) : null}

      <div className="flex flex-col gap-1">
        <label htmlFor={messageId} className="text-sm font-medium text-ink">
          {m.message}
        </label>
        <p id={`${messageId}-hint`} className="text-sm text-ink-muted">
          {m.messageHint}
        </p>
        <textarea
          id={messageId}
          name="message"
          rows={4}
          maxLength={1000}
          defaultValue={valueOf(state, "message")}
          aria-invalid={messageError ? true : undefined}
          aria-describedby={`${messageId}-hint${messageError ? ` ${messageId}-error` : ""}`}
          className={`${controlClass} ${messageError ? "border-danger-line" : "border-line-strong"}`}
        />
        {messageError ? (
          <p
            id={`${messageId}-error`}
            className="text-sm font-medium text-danger"
          >
            {messageError}
          </p>
        ) : null}
      </div>

      <fieldset className="flex flex-col gap-2 rounded-control border border-line bg-sunken p-4">
        <legend className="px-1 text-sm font-semibold text-ink">
          {m.consentNoticeHeading}
        </legend>
        <p id={`${consentId}-notice`} className="text-sm text-ink">
          {consentNotice}
        </p>
        <div className="flex min-h-11 items-center gap-3">
          <input
            id={consentId}
            type="checkbox"
            name="consent"
            required
            defaultChecked={
              state.status === "error" && "consent" in state.values
            }
            aria-describedby={`${consentId}-notice`}
            className="size-6 shrink-0"
          />
          <label
            htmlFor={consentId}
            className="flex min-h-11 flex-1 items-center text-base font-medium text-ink"
          >
            {m.consentLabel}
          </label>
        </div>
        {consentError ? (
          <p className="text-sm font-medium text-danger">{consentError}</p>
        ) : null}
      </fieldset>

      {/* Bot trap: hidden from people and from assistive technology, never tabbed to. A filled value means a script. */}
      <div
        aria-hidden="true"
        className="absolute left-[-10000px] top-auto h-px w-px overflow-hidden"
      >
        <label>
          Leave this field empty
          <input
            type="text"
            name={HONEYPOT_FIELD}
            tabIndex={-1}
            autoComplete="off"
            defaultValue=""
          />
        </label>
      </div>

      <Button type="submit" disabled={pending} className="self-start">
        {pending ? m.submitting : m.submit}
      </Button>
    </form>
  );
}
