"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.tasks;
type Option = { value: string; label: string };

function Select({
  label,
  name,
  options,
  defaultValue,
  error,
  required,
}: {
  label: string;
  name: string;
  options: Option[];
  defaultValue: string;
  error?: string | undefined;
  required?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-medium">{label}</span>
      <select
        name={name}
        defaultValue={defaultValue}
        required={required}
        aria-invalid={error ? true : undefined}
        className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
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

/** New task (Phase 27A.1). The server re-checks that the assignee may work in the chosen branch. */
export function CreateTaskForm({
  action,
  staff,
  branches,
  initial,
}: {
  action: FormAction;
  staff: Option[];
  branches: Option[];
  /** Phase 48: a task the assistant prepared, shown for the person to check and confirm. */
  initial?: { title?: string; dueOn?: string };
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.create}
      pendingLabel={m.creating}
      className="flex max-w-2xl flex-col gap-4"
    >
      {(state) => (
        <>
          <FormField
            label={m.fieldTitle}
            name="title"
            required
            maxLength={200}
            defaultValue={fieldValue(state, "title", initial?.title ?? "")}
            error={fieldError(state, "title")}
          />
          <label className="flex flex-col gap-1">
            <span className="font-medium">{m.fieldDescription}</span>
            <textarea
              name="description"
              rows={3}
              maxLength={4000}
              defaultValue={fieldValue(state, "description", "")}
              className="rounded-card border border-line p-3 bg-surface"
            />
          </label>
          <Select
            label={m.fieldAssignee}
            name="assigneeMembershipId"
            required
            options={[{ value: "", label: "—" }, ...staff]}
            defaultValue={fieldValue(state, "assigneeMembershipId", "")}
            error={fieldError(state, "assigneeMembershipId")}
          />
          <Select
            label={m.fieldBranch}
            name="branchId"
            options={[{ value: "", label: m.anyBranch }, ...branches]}
            defaultValue={fieldValue(state, "branchId", "")}
            error={fieldError(state, "branchId")}
          />
          <div className="flex flex-wrap gap-4">
            <FormField
              label={m.fieldDue}
              name="dueOn"
              type="date"
              defaultValue={fieldValue(state, "dueOn", initial?.dueOn ?? "")}
              error={fieldError(state, "dueOn")}
            />
            <Select
              label={m.fieldPriority}
              name="priority"
              options={Object.entries(m.priorities).map(([value, label]) => ({
                value,
                label,
              }))}
              defaultValue={fieldValue(state, "priority", "normal")}
            />
          </div>
          <div className="flex flex-wrap gap-4">
            <Select
              label={m.fieldResourceType}
              name="resourceType"
              options={[
                { value: "", label: m.noResource },
                ...Object.entries(m.resourceTypes).map(([value, label]) => ({
                  value,
                  label,
                })),
              ]}
              defaultValue={fieldValue(state, "resourceType", "")}
            />
            <FormField
              label={m.fieldResourceId}
              hint={m.fieldResourceIdHint}
              name="resourceId"
              autoComplete="off"
              maxLength={36}
              defaultValue={fieldValue(state, "resourceId", "")}
              error={fieldError(state, "resourceId")}
            />
          </div>
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" name="requiresReview" className="h-5 w-5" />
            {m.fieldReview}
          </label>
        </>
      )}
    </ActionForm>
  );
}

/** A one-button task action (start, cancel). */
export function TaskButton({
  action,
  taskId,
  label,
  pending,
  variant = "primary",
}: {
  action: FormAction;
  taskId: string;
  label: string;
  pending: string;
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={label}
      pendingLabel={pending}
      variant={variant}
      className="flex flex-col gap-2"
    >
      {() => <input type="hidden" name="taskId" value={taskId} />}
    </ActionForm>
  );
}

export function CompleteTaskForm({
  action,
  taskId,
}: {
  action: FormAction;
  taskId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.complete}
      pendingLabel={m.completing}
      className="flex max-w-2xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="taskId" value={taskId} />
          <label className="flex flex-col gap-1">
            <span className="font-medium">{m.completeNote}</span>
            <textarea
              name="note"
              rows={3}
              required
              maxLength={2000}
              defaultValue={fieldValue(state, "note", "")}
              className="rounded-card border border-line p-3 bg-surface"
            />
            {fieldError(state, "note") ? (
              <span className="text-sm text-danger">
                {fieldError(state, "note")}
              </span>
            ) : null}
          </label>
        </>
      )}
    </ActionForm>
  );
}

export function ReviewTaskForm({
  action,
  taskId,
  decision,
}: {
  action: FormAction;
  taskId: string;
  decision: "accept" | "reopen";
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={decision === "accept" ? m.accept : m.reopen}
      pendingLabel={m.reviewing}
      variant={decision === "accept" ? "primary" : "secondary"}
      className="flex max-w-2xl flex-col gap-3"
    >
      {() => (
        <>
          <input type="hidden" name="taskId" value={taskId} />
          <input type="hidden" name="decision" value={decision} />
          {decision === "reopen" ? (
            <FormField
              label={m.reviewComment}
              name="comment"
              maxLength={1000}
            />
          ) : null}
        </>
      )}
    </ActionForm>
  );
}

export function ReassignTaskForm({
  action,
  taskId,
  staff,
}: {
  action: FormAction;
  taskId: string;
  staff: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.reassign}
      pendingLabel={m.reassigning}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="taskId" value={taskId} />
          <Select
            label={m.fieldAssignee}
            name="assigneeMembershipId"
            options={staff}
            defaultValue={staff[0]?.value ?? ""}
            error={fieldError(state, "assigneeMembershipId")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function AttachTaskFileForm({
  action,
  taskId,
}: {
  action: FormAction;
  taskId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.attach}
      pendingLabel={m.attaching}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="taskId" value={taskId} />
          <label className="flex flex-col gap-1">
            <span className="text-sm text-ink-muted">{m.attachHint}</span>
            <input type="file" name="file" required className="min-h-11" />
            {fieldError(state, "file") ? (
              <span className="text-sm text-danger">
                {fieldError(state, "file")}
              </span>
            ) : null}
          </label>
        </>
      )}
    </ActionForm>
  );
}
