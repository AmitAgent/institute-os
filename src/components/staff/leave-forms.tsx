"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.leave;
type Option = { value: string; label: string };
const selectClass =
  "min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base";

function Select({
  label,
  name,
  options,
  defaultValue,
}: {
  label: string;
  name: string;
  options: Option[];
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

/** Hidden fields and a button; optionally a note. */
export function ButtonForm({
  action,
  hidden,
  label,
  variant = "secondary",
  withNote,
}: {
  action: FormAction;
  hidden: Record<string, string>;
  label: string;
  variant?: "primary" | "secondary" | "danger";
  withNote?: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={label}
      pendingLabel={m.asking}
      variant={variant}
      className="flex flex-wrap items-end gap-2"
    >
      <>
        {Object.entries(hidden).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        {withNote ? (
          <FormField label={m.note} name="note" maxLength={500} />
        ) : null}
      </>
    </ActionForm>
  );
}

/** Ask for leave: your own, or (for deciders) a colleague's. */
export function LeaveRequestForm({
  action,
  types,
  staff,
  today,
  initial = {},
}: {
  action: FormAction;
  types: Option[];
  /** Colleagues a decider may ask for; empty for your own only. */
  staff: Option[];
  today: string;
  /** Phase 52: what the assistant filled in (staff, dates). */
  initial?: { staffId?: string; startsOn?: string; endsOn?: string };
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.ask}
      pendingLabel={m.asking}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          {staff.length > 0 ? (
            <Select
              label={messages.nav.staff}
              name="staffId"
              options={staff}
              defaultValue={fieldValue(
                state,
                "staffId",
                staff.some((s) => s.value === initial.staffId)
                  ? initial.staffId!
                  : "",
              )}
            />
          ) : null}
          <Select
            label={m.type}
            name="typeId"
            options={types}
            defaultValue={fieldValue(state, "typeId", types[0]?.value ?? "")}
          />
          <FormField
            label={m.startsOn}
            name="startsOn"
            type="date"
            required
            defaultValue={fieldValue(
              state,
              "startsOn",
              initial.startsOn || today,
            )}
            error={fieldError(state, "startsOn")}
          />
          <FormField
            label={m.endsOn}
            name="endsOn"
            type="date"
            defaultValue={fieldValue(state, "endsOn", initial.endsOn ?? "")}
            error={fieldError(state, "endsOn")}
          />
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" name="halfDay" className="h-5 w-5" />
            <span>{m.halfDay}</span>
          </label>
          <FormField
            label={m.reason}
            name="reason"
            required
            minLength={3}
            maxLength={500}
            defaultValue={fieldValue(state, "reason", "")}
            error={fieldError(state, "reason")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function LeaveTypeForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addType}
      pendingLabel={m.asking}
      variant="secondary"
      className="flex flex-wrap items-end gap-3"
    >
      {(state) => (
        <>
          <FormField
            label={m.typeName}
            name="name"
            required
            maxLength={60}
            defaultValue={fieldValue(state, "name", "")}
            error={fieldError(state, "name")}
          />
          <FormField
            label={m.allowance}
            name="allowance"
            inputMode="decimal"
            maxLength={5}
            defaultValue={fieldValue(state, "allowance", "")}
            error={fieldError(state, "yearlyAllowanceDays")}
          />
          <label className="flex min-h-11 items-center gap-3 font-medium">
            <input
              type="checkbox"
              name="paid"
              defaultChecked
              className="size-5 shrink-0"
            />
            {m.paidType}
          </label>
        </>
      )}
    </ActionForm>
  );
}

export function SubstituteForm({
  action,
  leaveId,
  groupKey,
  choices,
  startsOn,
  endsOn,
}: {
  action: FormAction;
  leaveId: string;
  groupKey: string;
  choices: Option[];
  startsOn: string;
  endsOn: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.assign}
      pendingLabel={m.asking}
      variant="secondary"
      className="flex flex-wrap items-end gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="leaveId" value={leaveId} />
          <input type="hidden" name="groupKey" value={groupKey} />
          <Select
            label={m.substitute}
            name="substituteStaffId"
            options={choices}
            defaultValue={fieldValue(
              state,
              "substituteStaffId",
              choices[0]?.value ?? "",
            )}
          />
          <FormField
            label={m.from}
            name="startsOn"
            type="date"
            min={startsOn}
            max={endsOn}
            defaultValue={fieldValue(state, "startsOn", startsOn)}
          />
          <FormField
            label={m.to}
            name="endsOn"
            type="date"
            min={startsOn}
            max={endsOn}
            defaultValue={fieldValue(state, "endsOn", endsOn)}
          />
        </>
      )}
    </ActionForm>
  );
}

/** One person's mark for a day. */
export function StaffMarkForm({
  action,
  staffId,
  day,
  status,
}: {
  action: FormAction;
  staffId: string;
  day: string;
  status: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.save}
      pendingLabel={m.asking}
      variant="secondary"
      className="flex flex-wrap items-end gap-2"
    >
      <>
        <input type="hidden" name="staffId" value={staffId} />
        <input type="hidden" name="day" value={day} />
        <Select
          label={m.day}
          name="status"
          options={(
            Object.keys(
              m.attendanceStatuses,
            ) as (keyof typeof m.attendanceStatuses)[]
          ).map((k) => ({ value: k, label: m.attendanceStatuses[k] }))}
          defaultValue={status}
        />
        <FormField label={m.note} name="note" maxLength={300} />
      </>
    </ActionForm>
  );
}
