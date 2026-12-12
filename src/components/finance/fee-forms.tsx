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
import type { FormState } from "@/modules/organisation/form-state";

const m = messages.fees;

type Option = { value: string; label: string };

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

/** Add a fee head, or (with `feeHeadId`) rename one. */
export function FeeHeadForm({
  action,
  feeHeadId,
  name = "",
}: {
  action: FormAction;
  feeHeadId?: string;
  name?: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={feeHeadId ? m.saveHead : m.addHead}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          {feeHeadId ? (
            <input type="hidden" name="feeHeadId" value={feeHeadId} />
          ) : null}
          <FormField
            label={m.headName}
            hint={m.headNameHint}
            name="name"
            autoComplete="off"
            required
            maxLength={60}
            defaultValue={fieldValue(state, "name", name)}
            error={fieldError(state, "name")}
          />
        </>
      )}
    </ActionForm>
  );
}

export type FeeTerms = {
  name: string;
  amount: string;
  scheduleKind: string;
  intervalMonths: string;
  dueDay: string;
};

const EMPTY_TERMS: FeeTerms = {
  name: "",
  amount: "",
  scheduleKind: "",
  intervalMonths: "",
  dueDay: "",
};

function TermsFields({
  state,
  current,
  scheduleKinds,
}: {
  state: FormState;
  current: FeeTerms;
  scheduleKinds: Option[];
}) {
  return (
    <>
      <FormField
        label={m.structureName}
        hint={m.structureNameHint}
        name="name"
        autoComplete="off"
        required
        maxLength={100}
        defaultValue={fieldValue(state, "name", current.name)}
        error={fieldError(state, "name")}
      />
      <FormField
        label={m.amountLabel}
        hint={m.amountHint}
        name="amount"
        inputMode="decimal"
        autoComplete="off"
        required
        maxLength={20}
        defaultValue={fieldValue(state, "amount", current.amount)}
        error={fieldError(state, "amount")}
      />
      <Select
        label={m.scheduleKindLabel}
        name="scheduleKind"
        options={scheduleKinds}
        placeholder={m.chooseScheduleKind}
        value={fieldValue(state, "scheduleKind", current.scheduleKind)}
        error={fieldError(state, "scheduleKind")}
      />
      <FormField
        label={m.intervalLabel}
        hint={m.intervalHint}
        name="intervalMonths"
        inputMode="numeric"
        maxLength={2}
        defaultValue={fieldValue(
          state,
          "intervalMonths",
          current.intervalMonths,
        )}
        error={fieldError(state, "intervalMonths")}
      />
      <FormField
        label={m.dueDayLabel}
        hint={m.dueDayHint}
        name="dueDay"
        inputMode="numeric"
        maxLength={2}
        defaultValue={fieldValue(state, "dueDay", current.dueDay)}
        error={fieldError(state, "dueDay")}
      />
    </>
  );
}

/**
 * Add a fee structure for one branch-program pair (chosen on the step before, passed as `branchProgramId`). Year,
 * class and course are optional narrowings; only those of this pair are offered.
 */
export function FeeStructureForm({
  action,
  branchProgramId,
  heads,
  years,
  classes,
  courses,
  scheduleKinds,
}: {
  action: FormAction;
  branchProgramId: string;
  heads: Option[];
  years: Option[];
  classes: Option[];
  courses: Option[];
  scheduleKinds: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.createStructure}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="branchProgramId" value={branchProgramId} />
          <Select
            label={m.headLabel}
            name="feeHeadId"
            options={heads}
            placeholder={m.chooseHead}
            value={fieldValue(state, "feeHeadId", "")}
            error={fieldError(state, "feeHeadId")}
          />
          {years.length > 0 ? (
            <Select
              label={m.yearLabel}
              name="academicYearId"
              options={years}
              placeholder={m.anyYear}
              required={false}
              value={fieldValue(state, "academicYearId", "")}
              error={fieldError(state, "academicYearId")}
            />
          ) : null}
          {classes.length > 0 ? (
            <Select
              label={m.classLabel}
              name="classId"
              options={classes}
              placeholder={m.anyClass}
              required={false}
              value={fieldValue(state, "classId", "")}
              error={fieldError(state, "classId")}
            />
          ) : null}
          {courses.length > 0 ? (
            <Select
              label={m.courseLabel}
              name="courseId"
              options={courses}
              placeholder={m.anyCourse}
              required={false}
              value={fieldValue(state, "courseId", "")}
              error={fieldError(state, "courseId")}
            />
          ) : null}
          <TermsFields
            state={state}
            current={EMPTY_TERMS}
            scheduleKinds={scheduleKinds}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Change a structure's name, amount and schedule. */
export function FeeTermsForm({
  action,
  structureId,
  current,
  scheduleKinds,
  needsApproval = false,
}: {
  action: FormAction;
  structureId: string;
  current: FeeTerms;
  scheduleKinds: Option[];
  /** Phase 27B: the change goes for approval, so ask why and say so on the button. */
  needsApproval?: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={
        needsApproval ? messages.approvals.sendForApproval : m.saveStructure
      }
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="structureId" value={structureId} />
          <TermsFields
            state={state}
            current={current}
            scheduleKinds={scheduleKinds}
          />
          {needsApproval ? (
            <FormField
              label={messages.approvals.fieldReason}
              name="reason"
              maxLength={500}
              defaultValue={fieldValue(state, "reason", "")}
              error={fieldError(state, "reason")}
            />
          ) : null}
        </>
      )}
    </ActionForm>
  );
}
