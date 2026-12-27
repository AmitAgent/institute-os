"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";

const m = messages.carryon;

export function Select({
  label,
  name,
  defaultValue,
  options,
  error,
}: {
  label: string;
  name: string;
  defaultValue: string;
  options: { value: string; label: string }[];
  error?: string;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium text-ink">{label}</span>
      <select
        name={name}
        defaultValue={defaultValue}
        aria-invalid={error ? true : undefined}
        className="min-h-11 rounded-control border border-line-strong bg-surface px-3"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {error ? <span className="text-sm text-danger">{error}</span> : null}
    </label>
  );
}

export function TextArea({
  state,
  label,
  name,
  saved,
  hint,
  rows = 3,
  maxLength,
}: {
  state: FormState;
  label: string;
  name: string;
  saved: string;
  hint?: string;
  rows?: number;
  maxLength: number;
}) {
  const error = fieldError(state, name);
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium text-ink">{label}</span>
      {hint ? <span className="text-sm text-ink-muted">{hint}</span> : null}
      <textarea
        name={name}
        rows={rows}
        maxLength={maxLength}
        defaultValue={fieldValue(state, name, saved)}
        aria-invalid={error ? true : undefined}
        className="rounded-control border border-line-strong bg-surface p-3"
      />
      {error ? <span className="text-sm text-danger">{error}</span> : null}
    </label>
  );
}

/** First-time setup (Phase 29A). */
export function CreateWorkspaceForm({
  action,
  suggestedName,
}: {
  action: FormAction;
  suggestedName: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.create}
      pendingLabel={m.creating}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <FormField
          label={m.workspaceName}
          name="name"
          required
          maxLength={120}
          defaultValue={fieldValue(state, "name", suggestedName)}
          error={fieldError(state, "name")}
        />
      )}
    </ActionForm>
  );
}

export function WorkspaceForm({
  action,
  current,
}: {
  action: FormAction;
  current: { name: string; status: "active" | "paused" };
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveWorkspace}
      pendingLabel={m.savingWorkspace}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <FormField
            label={m.workspaceName}
            name="name"
            required
            maxLength={120}
            defaultValue={fieldValue(state, "name", current.name)}
            error={fieldError(state, "name")}
          />
          <Select
            label={m.status}
            name="status"
            defaultValue={fieldValue(state, "status", current.status)}
            options={[
              { value: "active", label: m.statuses.active },
              { value: "paused", label: m.statuses.paused },
            ]}
          />
        </>
      )}
    </ActionForm>
  );
}

export type BrandingValues = {
  displayName: string;
  teacherName: string | null;
  address: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  websiteUrl: string | null;
  socialLinks: string[];
  standardDescription: string | null;
  disclaimer: string | null;
  defaultLanguage: "en" | "hi";
  defaultHashtags: string[];
  playlistPreferences: string | null;
};

export function BrandingForm({
  action,
  current,
}: {
  action: FormAction;
  current: BrandingValues;
}) {
  const text = (
    state: FormState,
    name: keyof BrandingValues,
    label: string,
    max: number,
    type = "text",
  ) => (
    <FormField
      label={label}
      name={name}
      type={type}
      maxLength={max}
      required={name === "displayName"}
      defaultValue={fieldValue(state, name, String(current[name] ?? ""))}
      error={fieldError(state, name)}
    />
  );
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveBranding}
      pendingLabel={m.savingBranding}
      className="flex max-w-2xl flex-col gap-4"
    >
      {(state) => (
        <>
          {text(state, "displayName", m.displayName, 120)}
          {text(state, "teacherName", m.teacherName, 120)}
          <TextArea
            state={state}
            label={m.address}
            name="address"
            saved={current.address ?? ""}
            maxLength={500}
            rows={2}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            {text(state, "contactPhone", m.contactPhone, 40, "tel")}
            {text(state, "contactEmail", m.contactEmail, 254, "email")}
          </div>
          {text(state, "websiteUrl", m.websiteUrl, 500, "url")}
          <TextArea
            state={state}
            label={m.socialLinks}
            hint={m.socialLinksHint}
            name="socialLinks"
            saved={current.socialLinks.join("\n")}
            maxLength={5200}
          />
          <TextArea
            state={state}
            label={m.standardDescription}
            name="standardDescription"
            saved={current.standardDescription ?? ""}
            maxLength={3000}
            rows={5}
          />
          <TextArea
            state={state}
            label={m.disclaimer}
            name="disclaimer"
            saved={current.disclaimer ?? ""}
            maxLength={1000}
          />
          <Select
            label={m.defaultLanguage}
            name="defaultLanguage"
            defaultValue={fieldValue(
              state,
              "defaultLanguage",
              current.defaultLanguage,
            )}
            options={[
              { value: "en", label: m.languages.en },
              { value: "hi", label: m.languages.hi },
            ]}
            error={fieldError(state, "defaultLanguage")}
          />
          <TextArea
            state={state}
            label={m.defaultHashtags}
            hint={m.defaultHashtagsHint}
            name="defaultHashtags"
            saved={current.defaultHashtags.join("\n")}
            maxLength={1000}
          />
          <TextArea
            state={state}
            label={m.playlistPreferences}
            name="playlistPreferences"
            saved={current.playlistPreferences ?? ""}
            maxLength={1000}
          />
        </>
      )}
    </ActionForm>
  );
}

export function BudgetForm({
  action,
  currentUsd,
}: {
  action: FormAction;
  currentUsd: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveBudget}
      pendingLabel={m.savingBudget}
      className="flex max-w-sm flex-col gap-4"
    >
      {(state) => (
        <FormField
          label={m.monthlyLimit}
          hint={m.monthlyLimitHint}
          name="monthlyLimitUsd"
          inputMode="decimal"
          required
          defaultValue={fieldValue(state, "monthlyLimitUsd", currentUsd)}
          error={fieldError(state, "monthlyLimitUsd")}
        />
      )}
    </ActionForm>
  );
}

export function CheckProviderForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.check}
      pendingLabel={m.checking}
      variant="secondary"
      className="flex max-w-sm flex-col gap-3"
    />
  );
}

const y = messages.carryon.youtube;

export function CheckYouTubeForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={y.check}
      pendingLabel={y.checking}
      variant="secondary"
      className="flex max-w-sm flex-col gap-3"
    />
  );
}

export function DisconnectYouTubeForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={y.disconnect}
      pendingLabel={y.disconnecting}
      variant="danger"
      className="flex max-w-sm flex-col gap-3"
    />
  );
}
