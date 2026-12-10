"use client";
import { useId } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.staff;

type Option = { value: string; label: string };

export type StaffFormValues = {
  fullName: string;
  homeBranchId: string;
  employmentStatus: string;
  subjectExpertise: string;
  joinedOn: string;
  leftOn: string;
};

const EMPTY: StaffFormValues = {
  fullName: "",
  homeBranchId: "",
  employmentStatus: "active",
  subjectExpertise: "",
  joinedOn: "",
  leftOn: "",
};

function Select({
  label,
  hint,
  name,
  options,
  value,
  placeholder,
  error,
  required = true,
}: {
  label: string;
  hint?: string;
  name: string;
  options: Option[];
  value: string;
  placeholder: string;
  error?: string;
  required?: boolean;
}) {
  const id = useId();
  const describedBy =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-slate-900">
        {label}
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-slate-700">
          {hint}
        </p>
      ) : null}
      <select
        id={id}
        name={name}
        required={required}
        defaultValue={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className="min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error ? (
        <p id={`${id}-error`} className="text-sm font-medium text-red-800">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Add a staff member, or (with `staffId`) edit one. Identity and employment facts only: no HR or pay fields. */
export function StaffForm({
  action,
  branches,
  statuses,
  staffId,
  current = EMPTY,
}: {
  action: FormAction;
  branches: Option[];
  statuses: Option[];
  staffId?: string;
  current?: StaffFormValues;
}) {
  const editing = Boolean(staffId);
  return (
    <ActionForm
      action={action}
      submitLabel={editing ? m.save : m.create}
      pendingLabel={editing ? m.saving : m.creating}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          {staffId ? (
            <input type="hidden" name="staffId" value={staffId} />
          ) : null}
          <FormField
            label={m.fullName}
            name="fullName"
            autoComplete="off"
            required
            maxLength={100}
            defaultValue={fieldValue(state, "fullName", current.fullName)}
            error={fieldError(state, "fullName")}
          />
          <Select
            label={m.homeBranch}
            hint={m.homeBranchHint}
            name="homeBranchId"
            options={branches}
            placeholder={m.chooseBranch}
            value={fieldValue(state, "homeBranchId", current.homeBranchId)}
            error={fieldError(state, "homeBranchId")}
          />
          <Select
            label={m.employmentStatus}
            name="employmentStatus"
            options={statuses}
            placeholder={m.chooseStatus}
            value={fieldValue(
              state,
              "employmentStatus",
              current.employmentStatus,
            )}
            error={fieldError(state, "employmentStatus")}
          />
          <FormField
            label={m.subjectExpertise}
            hint={m.subjectExpertiseHint}
            name="subjectExpertise"
            autoComplete="off"
            maxLength={200}
            defaultValue={fieldValue(
              state,
              "subjectExpertise",
              current.subjectExpertise,
            )}
            error={fieldError(state, "subjectExpertise")}
          />
          <FormField
            label={m.joinedOn}
            name="joinedOn"
            type="date"
            defaultValue={fieldValue(state, "joinedOn", current.joinedOn)}
            error={fieldError(state, "joinedOn")}
          />
          <FormField
            label={m.leftOn}
            hint={m.leftOnHint}
            name="leftOn"
            type="date"
            defaultValue={fieldValue(state, "leftOn", current.leftOn)}
            error={fieldError(state, "leftOn")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Link the record to an existing sign-in account of this institute. */
export function LinkAccountForm({
  action,
  staffId,
  accounts,
}: {
  action: FormAction;
  staffId: string;
  accounts: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.link}
      pendingLabel={m.linking}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="staffId" value={staffId} />
          <Select
            label={m.chooseAccount}
            name="membershipId"
            options={accounts}
            placeholder={m.chooseAccountPlaceholder}
            value=""
            error={fieldError(state, "membershipId")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** A one-button form (archive, restore, remove link) that sends only the staff record's id. */
export function StaffButtonForm({
  action,
  staffId,
  label,
  pendingLabel,
  variant = "secondary",
}: {
  action: FormAction;
  staffId: string;
  label: string;
  pendingLabel: string;
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={label}
      pendingLabel={pendingLabel}
      variant={variant}
      className="flex flex-col items-start gap-3"
    >
      <input type="hidden" name="staffId" value={staffId} />
    </ActionForm>
  );
}

/** Place a staff member at a branch-program pair from a start date, optionally to a last day. */
export function StaffPairForm({
  action,
  staffId,
  pairs,
  today,
}: {
  action: FormAction;
  staffId: string;
  pairs: Option[];
  today: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addPair}
      pendingLabel={m.adding}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="staffId" value={staffId} />
          <Select
            label={m.pairLabel}
            name="branchProgramId"
            options={pairs}
            placeholder={m.choosePair}
            value={fieldValue(state, "branchProgramId", "")}
            error={fieldError(state, "branchProgramId")}
          />
          <DateFields state={state} today={today} />
        </>
      )}
    </ActionForm>
  );
}

function DateFields({
  state,
  today,
}: {
  state: Parameters<typeof fieldValue>[0];
  today: string;
}) {
  return (
    <div className="flex flex-wrap gap-4">
      <FormField
        label={m.startsOn}
        name="startsOn"
        type="date"
        required
        defaultValue={fieldValue(state, "startsOn", today)}
        error={fieldError(state, "startsOn")}
      />
      <FormField
        label={m.endsOnOptional}
        hint={m.endsOnHint}
        name="endsOn"
        type="date"
        defaultValue={fieldValue(state, "endsOn", "")}
        error={fieldError(state, "endsOn")}
      />
    </div>
  );
}

/**
 * Add a teacher to a section (class teacher or subject teacher) or to a batch (subject teacher only). The group is a
 * hidden field; the service takes the branch, program and course from it.
 */
export function TeacherForm({
  action,
  group,
  staff,
  subjects,
  roles,
  today,
}: {
  action: FormAction;
  group: { sectionId: string } | { batchId: string };
  staff: Option[];
  subjects: Option[];
  /** Role choices for a section. A batch passes none: it only has subject teachers. */
  roles?: Option[];
  today: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.assignTeacher}
      pendingLabel={m.adding}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          {"sectionId" in group ? (
            <input type="hidden" name="sectionId" value={group.sectionId} />
          ) : (
            <input type="hidden" name="batchId" value={group.batchId} />
          )}
          <Select
            label={m.teacherLabel}
            name="staffId"
            options={staff}
            placeholder={m.chooseTeacher}
            value={fieldValue(state, "staffId", "")}
            error={fieldError(state, "staffId")}
          />
          {roles ? (
            <Select
              label={m.roleLabel}
              name="kind"
              options={roles}
              placeholder={m.chooseRole}
              value={fieldValue(state, "kind", "")}
              error={fieldError(state, "kind")}
            />
          ) : (
            <input type="hidden" name="kind" value="subject_teacher" />
          )}
          <Select
            label={m.subjectLabel}
            {...(roles ? { hint: m.subjectHintSection } : {})}
            name="subjectId"
            options={subjects}
            placeholder={roles ? m.noSubject : m.chooseSubject}
            required={!roles}
            value={fieldValue(state, "subjectId", "")}
            error={fieldError(state, "subjectId")}
          />
          <DateFields state={state} today={today} />
        </>
      )}
    </ActionForm>
  );
}

/** End one assignment: its last day is today unless another day is given. */
export function EndAssignmentForm({
  action,
  assignmentId,
  label,
}: {
  action: FormAction;
  assignmentId: string;
  label: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.end}
      pendingLabel={m.ending}
      variant="secondary"
      className="flex flex-wrap items-end gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="assignmentId" value={assignmentId} />
          <FormField
            label={`${m.endLabel}: ${label}`}
            hint={m.endHint}
            name="endsOn"
            type="date"
            defaultValue={fieldValue(state, "endsOn", "")}
            error={fieldError(state, "endsOn")}
          />
        </>
      )}
    </ActionForm>
  );
}
