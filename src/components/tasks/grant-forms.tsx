"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.grants;
type Option = { value: string; label: string };

function Select(props: {
  label: string;
  name: string;
  options: Option[];
  defaultValue: string;
  error?: string | undefined;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-medium">{props.label}</span>
      <select
        name={props.name}
        defaultValue={props.defaultValue}
        className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
      >
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {props.error ? (
        <span className="text-sm text-danger">{props.error}</span>
      ) : null}
    </label>
  );
}

export function GrantForm({
  action,
  staff,
  permissions,
  tasks,
  resourceTypes,
}: {
  action: FormAction;
  staff: Option[];
  permissions: Option[];
  tasks: Option[];
  resourceTypes: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.give}
      pendingLabel={m.giving}
      className="flex max-w-2xl flex-col gap-4"
    >
      {(state) => (
        <>
          <Select
            label={m.fieldWho}
            name="membershipId"
            options={[{ value: "", label: "—" }, ...staff]}
            defaultValue={fieldValue(state, "membershipId", "")}
            error={fieldError(state, "membershipId")}
          />
          <Select
            label={m.fieldPermission}
            name="permission"
            options={[{ value: "", label: "—" }, ...permissions]}
            defaultValue={fieldValue(state, "permission", "")}
            error={fieldError(state, "permission")}
          />
          <FormField
            label={m.fieldDays}
            name="days"
            type="number"
            min={1}
            max={30}
            required
            defaultValue={fieldValue(state, "days", "1")}
            error={fieldError(state, "days")}
          />
          <FormField
            label={m.fieldReason}
            name="reason"
            required
            maxLength={300}
            defaultValue={fieldValue(state, "reason", "")}
            error={fieldError(state, "reason")}
          />
          <Select
            label={m.fieldTask}
            name="taskId"
            options={[{ value: "", label: m.noTask }, ...tasks]}
            defaultValue={fieldValue(state, "taskId", "")}
          />
          <div className="flex flex-wrap gap-4">
            <Select
              label={m.fieldResourceType}
              name="resourceType"
              options={[{ value: "", label: m.allRecords }, ...resourceTypes]}
              defaultValue={fieldValue(state, "resourceType", "")}
            />
            <FormField
              label={m.fieldResourceId}
              name="resourceId"
              maxLength={36}
              autoComplete="off"
              defaultValue={fieldValue(state, "resourceId", "")}
              error={fieldError(state, "resourceId")}
            />
          </div>
        </>
      )}
    </ActionForm>
  );
}

export function RevokeGrantForm({
  action,
  grantId,
}: {
  action: FormAction;
  grantId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.revoke}
      pendingLabel={m.revoking}
      variant="danger"
      className="flex flex-col gap-2"
    >
      {() => <input type="hidden" name="grantId" value={grantId} />}
    </ActionForm>
  );
}
