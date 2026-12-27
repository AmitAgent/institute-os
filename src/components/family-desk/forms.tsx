"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.familyDesk;
type Option = { value: string; label: string };
const selectClass =
  "min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base";
const areaClass =
  "min-h-28 rounded-control border border-line-strong bg-surface px-3 py-2 text-base";

function Select({
  label,
  name,
  options,
  defaultValue,
}: {
  label: string;
  name: string;
  options: readonly Option[];
  defaultValue: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <select name={name} defaultValue={defaultValue} className={selectClass}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function TextArea({
  label,
  name,
  defaultValue,
  error,
  maxLength,
  required,
}: {
  label: string;
  name: string;
  defaultValue: string;
  error?: string;
  maxLength: number;
  required?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <textarea
        name={name}
        defaultValue={defaultValue}
        maxLength={maxLength}
        required={required}
        aria-invalid={error ? true : undefined}
        className={areaClass}
      />
      {error ? <span className="font-medium text-danger">{error}</span> : null}
    </label>
  );
}

const options = <K extends string>(labels: Record<K, string>): Option[] =>
  (Object.entries(labels) as [K, string][]).map(([value, label]) => ({
    value,
    label,
  }));

/** Hidden fields and one button. */
export function DeskButton({
  action,
  hidden,
  label,
  variant = "secondary",
}: {
  action: FormAction;
  hidden: Record<string, string>;
  label: string;
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={label}
      pendingLabel={m.saving}
      variant={variant}
      className="flex flex-wrap items-end gap-2"
    >
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
    </ActionForm>
  );
}

export function FollowupForm({
  action,
  enquiryId,
  assignable,
  assignedMembershipId,
  dueOn,
}: {
  action: FormAction;
  enquiryId: string;
  assignable: Option[];
  assignedMembershipId: string | null;
  dueOn: string | null;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveFollowup}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-wrap items-end gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="enquiryId" value={enquiryId} />
          <Select
            label={m.owner}
            name="assignedMembershipId"
            options={[{ value: "", label: m.noOwner }, ...assignable]}
            defaultValue={fieldValue(
              state,
              "assignedMembershipId",
              assignedMembershipId ?? "",
            )}
          />
          <FormField
            label={m.dueOn}
            name="dueOn"
            type="date"
            defaultValue={fieldValue(state, "dueOn", dueOn ?? "")}
            error={fieldError(state, "dueOn")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function ActivityForm({
  action,
  enquiryId,
}: {
  action: FormAction;
  enquiryId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.logActivity}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="enquiryId" value={enquiryId} />
          <Select
            label={m.activityKind}
            name="kind"
            options={options(m.activityKinds)}
            defaultValue={fieldValue(state, "kind", "call")}
          />
          <Select
            label={m.outcome}
            name="outcome"
            options={[
              { value: "", label: m.noOutcome },
              ...options(m.outcomes),
            ]}
            defaultValue={fieldValue(state, "outcome", "")}
          />
          <TextArea
            label={m.note}
            name="note"
            maxLength={1000}
            defaultValue={fieldValue(state, "note", "")}
            error={fieldError(state, "note")}
          />
          <FormField
            label={m.nextFollowUp}
            name="nextFollowUpOn"
            type="date"
            defaultValue={fieldValue(state, "nextFollowUpOn", "")}
            error={fieldError(state, "nextFollowUpOn")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** A parent's (or staff's, for a family) new request. */
export function RaiseRequestForm({
  action,
  childOptions,
  guardianId,
  withPriority,
}: {
  action: FormAction;
  childOptions: Option[];
  guardianId?: string;
  withPriority?: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.raise}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          {guardianId ? (
            <input type="hidden" name="guardianId" value={guardianId} />
          ) : null}
          <Select
            label={m.kind}
            name="kind"
            options={options(m.kinds)}
            defaultValue={fieldValue(state, "kind", "query")}
          />
          <Select
            label={m.category}
            name="category"
            options={options(m.categories)}
            defaultValue={fieldValue(state, "category", "academics")}
          />
          {childOptions.length > 0 ? (
            <Select
              label={m.child}
              name="studentId"
              options={[{ value: "", label: m.noChild }, ...childOptions]}
              defaultValue={fieldValue(state, "studentId", "")}
            />
          ) : null}
          {withPriority ? (
            <Select
              label={m.priority}
              name="priority"
              options={options(m.priorities)}
              defaultValue={fieldValue(state, "priority", "normal")}
            />
          ) : null}
          <FormField
            label={m.subject}
            name="subject"
            required
            minLength={3}
            maxLength={150}
            defaultValue={fieldValue(state, "subject", "")}
            error={fieldError(state, "subject")}
          />
          <TextArea
            label={m.body}
            name="body"
            required
            maxLength={3000}
            defaultValue={fieldValue(state, "body", "")}
            error={fieldError(state, "body")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function ReplyForm({
  action,
  requestId,
  allowInternal,
  hint,
  draft = "",
}: {
  action: FormAction;
  requestId: string;
  allowInternal?: boolean;
  hint?: string;
  /** Phase 52: a reply the assistant drafted from Sir's words, sent only when Sir presses Send. */
  draft?: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.send}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="requestId" value={requestId} />
          {hint ? <p className="text-sm text-ink-muted">{hint}</p> : null}
          <TextArea
            label={m.replyLabel}
            name="body"
            required
            maxLength={3000}
            defaultValue={
              state.status === "success" ? "" : fieldValue(state, "body", draft)
            }
            error={fieldError(state, "body")}
          />
          {allowInternal ? (
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" name="internal" className="h-5 w-5" />
              <span>{m.internalLabel}</span>
            </label>
          ) : null}
        </>
      )}
    </ActionForm>
  );
}

export function ManageRequestForm({
  action,
  requestId,
  assignable,
  assignedMembershipId,
  priority,
  status,
}: {
  action: FormAction;
  requestId: string;
  assignable: Option[];
  assignedMembershipId: string | null;
  priority: string;
  status: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.update}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-wrap items-end gap-3"
    >
      <input type="hidden" name="requestId" value={requestId} />
      <Select
        label={m.assignee}
        name="assignedMembershipId"
        options={[{ value: "", label: m.unassigned }, ...assignable]}
        defaultValue={assignedMembershipId ?? ""}
      />
      <Select
        label={m.priority}
        name="priority"
        options={options(m.priorities)}
        defaultValue={priority}
      />
      <Select
        label={m.status}
        name="status"
        options={[
          { value: "open", label: m.statuses.open },
          { value: "in_progress", label: m.statuses.in_progress },
        ]}
        defaultValue={status}
      />
    </ActionForm>
  );
}

export function ResolveForm({
  action,
  requestId,
}: {
  action: FormAction;
  requestId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.resolve}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="requestId" value={requestId} />
          <TextArea
            label={m.resolution}
            name="resolution"
            required
            maxLength={2000}
            defaultValue={fieldValue(state, "resolution", "")}
            error={fieldError(state, "resolution")}
          />
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" name="close" className="h-5 w-5" />
            <span>{m.close}</span>
          </label>
        </>
      )}
    </ActionForm>
  );
}

export function AnnouncementForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveDraft}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <FormField
            label={m.announcementTitle}
            name="title"
            required
            minLength={3}
            maxLength={150}
            defaultValue={fieldValue(state, "title", "")}
            error={fieldError(state, "title")}
          />
          <TextArea
            label={m.announcementBody}
            name="body"
            required
            maxLength={3000}
            defaultValue={fieldValue(state, "body", "")}
            error={fieldError(state, "body")}
          />
          <FormField
            label={m.announcementExpires}
            name="expiresOn"
            type="date"
            defaultValue={fieldValue(state, "expiresOn", "")}
            error={fieldError(state, "expiresOn")}
          />
        </>
      )}
    </ActionForm>
  );
}
