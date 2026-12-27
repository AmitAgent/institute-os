"use client";
import { useId } from "react";
import { FormField } from "@/components/ui/form-field";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";

const m = messages.publicSite;

const controlClass =
  "w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-base text-ink";

/** A tick box that keeps what was ticked when a save fails. */
function Check({
  name,
  label,
  hint,
  state,
  saved,
  error,
}: {
  name: string;
  label: string;
  hint?: string;
  state: FormState;
  saved: boolean;
  error?: string | undefined;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const checked = state.status === "error" ? name in state.values : saved;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-11 items-center gap-3">
        <input
          id={id}
          type="checkbox"
          name={name}
          defaultChecked={checked}
          aria-describedby={hint ? hintId : undefined}
          className="size-6 shrink-0"
        />
        <label
          htmlFor={id}
          className="flex min-h-11 flex-1 items-center text-base font-medium text-ink"
        >
          {label}
        </label>
      </div>
      {hint ? (
        <p id={hintId} className="ml-9 text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="ml-9 text-sm font-medium text-danger">{error}</p>
      ) : null}
    </div>
  );
}

function Area({
  name,
  label,
  hint,
  rows,
  max,
  state,
  saved,
}: {
  name: string;
  label: string;
  hint: string;
  rows: number;
  max: number;
  state: FormState;
  saved: string;
}) {
  const id = useId();
  const error = fieldError(state, name);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <p id={`${id}-hint`} className="text-sm text-ink-muted">
        {hint}
      </p>
      <textarea
        id={id}
        name={name}
        rows={rows}
        maxLength={max}
        aria-describedby={`${id}-hint`}
        aria-invalid={error ? true : undefined}
        className={controlClass}
        defaultValue={fieldValue(state, name, saved)}
      />
      {error ? (
        <p className="text-sm font-medium text-danger">{error}</p>
      ) : null}
    </div>
  );
}

export function PublicSiteForm({
  action,
  intro,
  about,
  contactApproved,
  maxIntro,
  maxAbout,
}: {
  action: FormAction;
  intro: string | null;
  about: string | null;
  contactApproved: boolean;
  maxIntro: number;
  maxAbout: number;
}) {
  return (
    <ActionForm action={action} submitLabel={m.save} pendingLabel={m.saving}>
      {(state) => (
        <>
          <Area
            name="publicIntro"
            label={m.introLabel}
            hint={m.introHint}
            rows={2}
            max={maxIntro}
            state={state}
            saved={intro ?? ""}
          />
          <Area
            name="publicAbout"
            label={m.aboutLabel}
            hint={m.aboutHint}
            rows={8}
            max={maxAbout}
            state={state}
            saved={about ?? ""}
          />
          <Check
            name="contactApproved"
            label={m.contactApprovedLabel}
            hint={m.contactApprovedHint}
            state={state}
            saved={contactApproved}
          />
        </>
      )}
    </ActionForm>
  );
}

export function ProgramPublicForm({
  action,
  programId,
  listed,
  summary,
  maxSummary,
}: {
  action: FormAction;
  programId: string;
  listed: boolean;
  summary: string | null;
  maxSummary: number;
}) {
  return (
    <ActionForm action={action} submitLabel={m.save} pendingLabel={m.saving}>
      {(state) => (
        <>
          <input type="hidden" name="programId" value={programId} />
          <Check
            name="listed"
            label={m.listedLabel}
            hint={m.programListedHint}
            state={state}
            saved={listed}
          />
          <Area
            name="summary"
            label={m.summaryLabel}
            hint={m.summaryHint}
            rows={4}
            max={maxSummary}
            state={state}
            saved={summary ?? ""}
          />
        </>
      )}
    </ActionForm>
  );
}

export function BranchPublicForm({
  action,
  branchId,
  listed,
  contactApproved,
}: {
  action: FormAction;
  branchId: string;
  listed: boolean;
  contactApproved: boolean;
}) {
  return (
    <ActionForm action={action} submitLabel={m.save} pendingLabel={m.saving}>
      {(state) => (
        <>
          <input type="hidden" name="branchId" value={branchId} />
          <Check
            name="listed"
            label={m.listedLabel}
            hint={m.branchListedHint}
            state={state}
            saved={listed}
          />
          <Check
            name="contactApproved"
            label={m.branchContactLabel}
            hint={m.branchContactHint}
            state={state}
            saved={contactApproved}
            error={fieldError(state, "contactApproved")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function InstituteContactForm({
  action,
  contact,
}: {
  action: FormAction;
  contact: {
    contactPhone: string | null;
    contactEmail: string | null;
    addressLine: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
  };
}) {
  return (
    <ActionForm action={action} submitLabel={m.save} pendingLabel={m.saving}>
      {(state) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label={m.phone}
              name="contactPhone"
              type="tel"
              maxLength={20}
              autoComplete="off"
              defaultValue={fieldValue(
                state,
                "contactPhone",
                contact.contactPhone ?? "",
              )}
              error={fieldError(state, "contactPhone")}
            />
            <FormField
              label={m.email}
              name="contactEmail"
              type="email"
              maxLength={254}
              autoComplete="off"
              defaultValue={fieldValue(
                state,
                "contactEmail",
                contact.contactEmail ?? "",
              )}
              error={fieldError(state, "contactEmail")}
            />
          </div>
          <FormField
            label={m.addressLine}
            name="addressLine"
            maxLength={200}
            autoComplete="off"
            defaultValue={fieldValue(
              state,
              "addressLine",
              contact.addressLine ?? "",
            )}
            error={fieldError(state, "addressLine")}
          />
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField
              label={m.city}
              name="city"
              maxLength={80}
              defaultValue={fieldValue(state, "city", contact.city ?? "")}
              error={fieldError(state, "city")}
            />
            <FormField
              label={m.state}
              name="state"
              maxLength={80}
              defaultValue={fieldValue(state, "state", contact.state ?? "")}
              error={fieldError(state, "state")}
            />
            <FormField
              label={m.postalCode}
              name="postalCode"
              maxLength={10}
              defaultValue={fieldValue(
                state,
                "postalCode",
                contact.postalCode ?? "",
              )}
              error={fieldError(state, "postalCode")}
            />
          </div>
        </>
      )}
    </ActionForm>
  );
}
