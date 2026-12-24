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

const m = messages.academics;
const en = messages.enrollments;

type Option = { value: string; label: string };

/** A labelled drop-down that shows the error the last submit gave for it. */
function Select({
  label,
  name,
  options,
  value,
  placeholder,
  error,
}: {
  label: string;
  name: string;
  options: Option[];
  value: string;
  placeholder?: string;
  error?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-slate-900">
        {label}
      </label>
      <select
        id={id}
        name={name}
        required
        defaultValue={value}
        aria-invalid={error ? true : undefined}
        className="min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
      >
        {placeholder ? <option value="">{placeholder}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error ? (
        <p className="text-sm font-medium text-red-800">{error}</p>
      ) : null}
    </div>
  );
}

/** Add (no `year`) or change (with `year`) an academic year. */
export function YearForm({
  action,
  year,
  suggestion,
}: {
  action: FormAction;
  year?: { id: string; name: string; startsOn: string; endsOn: string };
  suggestion?: { name: string; startsOn: string; endsOn: string };
}) {
  const saved = year ?? suggestion ?? { name: "", startsOn: "", endsOn: "" };
  return (
    <ActionForm
      action={action}
      submitLabel={year ? m.saveYear : m.createYear}
      pendingLabel={m.saving}
    >
      {(state) => (
        <>
          {year ? <input type="hidden" name="yearId" value={year.id} /> : null}
          <FormField
            label={m.yearName}
            name="name"
            required
            maxLength={50}
            autoComplete="off"
            defaultValue={fieldValue(state, "name", saved.name)}
            error={fieldError(state, "name")}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label={m.yearStarts}
              hint={m.yearDateHint}
              name="startsOn"
              type="date"
              required
              defaultValue={fieldValue(state, "startsOn", saved.startsOn)}
              error={fieldError(state, "startsOn")}
            />
            <FormField
              label={m.yearEnds}
              name="endsOn"
              type="date"
              required
              defaultValue={fieldValue(state, "endsOn", saved.endsOn)}
              error={fieldError(state, "endsOn")}
            />
          </div>
        </>
      )}
    </ActionForm>
  );
}

/**
 * A class or subject: a name, an optional place in the list and, when adding, the program and branch it belongs to.
 * A section uses it too, with no order and no program (`showOrder={false}`).
 */
export function NameForm({
  action,
  hidden = {},
  nameLabel,
  nameHint,
  submitLabel,
  pairs,
  current,
  showOrder = true,
}: {
  action: FormAction;
  hidden?: Record<string, string>;
  nameLabel: string;
  nameHint?: string;
  submitLabel: string;
  /** Present when adding: the programs the new row may belong to. */
  pairs?: Option[];
  current?: { name: string; sortOrder?: number };
  showOrder?: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={submitLabel}
      pendingLabel={m.saving}
    >
      {(state) => (
        <>
          {Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          {pairs ? (
            <Select
              label={m.program}
              name="branchProgramId"
              options={pairs}
              placeholder={m.chooseProgram}
              value={fieldValue(state, "branchProgramId", "")}
              error={fieldError(state, "branchProgramId")}
            />
          ) : null}
          <FormField
            label={nameLabel}
            hint={nameHint}
            name="name"
            required
            maxLength={50}
            autoComplete="off"
            defaultValue={fieldValue(state, "name", current?.name ?? "")}
            error={fieldError(state, "name")}
          />
          {showOrder ? (
            <FormField
              label={m.sortOrder}
              hint={m.sortOrderHint}
              name="sortOrder"
              type="number"
              inputMode="numeric"
              min={0}
              max={1000}
              defaultValue={fieldValue(
                state,
                "sortOrder",
                current?.sortOrder === undefined
                  ? ""
                  : String(current.sortOrder),
              )}
              error={fieldError(state, "sortOrder")}
            />
          ) : null}
        </>
      )}
    </ActionForm>
  );
}

/** One button that archives or restores, depending on the current state. */
export function ArchiveForm({
  archived,
  archiveAction,
  restoreAction,
  idName,
  id,
}: {
  archived: boolean;
  archiveAction: FormAction;
  restoreAction: FormAction;
  idName: string;
  id: string;
}) {
  return (
    <ActionForm
      action={archived ? restoreAction : archiveAction}
      submitLabel={archived ? m.restore : m.archive}
      pendingLabel={m.saving}
      variant={archived ? "primary" : "danger"}
      className="flex items-center gap-2"
    >
      <input type="hidden" name={idName} value={id} />
    </ActionForm>
  );
}

/** Copy the sections of another year onto the year being looked at. */
export function CopySectionsForm({
  action,
  toYearId,
  years,
}: {
  action: FormAction;
  toYearId: string;
  years: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.copyButton}
      pendingLabel={m.copying}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="toYearId" value={toYearId} />
          <Select
            label={m.copyFrom}
            name="fromYearId"
            options={years}
            placeholder="…"
            value={fieldValue(state, "fromYearId", "")}
            error={fieldError(state, "fromYearId")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** The subjects one class studies, as tick boxes. */
export function ClassSubjectsForm({
  action,
  classId,
  subjects,
  chosen,
}: {
  action: FormAction;
  classId: string;
  subjects: Option[];
  chosen: string[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.classSubjectsSave}
      pendingLabel={m.classSubjectsSave}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      {() => (
        <>
          <input type="hidden" name="classId" value={classId} />
          {subjects.map((s) => (
            <label key={s.value} className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                name="subjectId"
                value={s.value}
                defaultChecked={chosen.includes(s.value)}
                className="size-5"
              />
              {s.label}
            </label>
          ))}
        </>
      )}
    </ActionForm>
  );
}

/** Place a student in one section for that section's year, or move them there. The reason may be left empty. */
export function PlacementForm({
  action,
  enrollmentId,
  sections,
  moving,
}: {
  action: FormAction;
  enrollmentId: string;
  sections: Option[];
  moving: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={moving ? en.placementMove : en.placementSave}
      pendingLabel={en.placementSaving}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="enrollmentId" value={enrollmentId} />
          <Select
            label={en.placementChoose}
            name="sectionId"
            options={sections}
            placeholder="…"
            value={fieldValue(state, "sectionId", "")}
            error={fieldError(state, "sectionId")}
          />
          <FormField
            label={en.placementReason}
            hint={en.placementReasonHint}
            name="reason"
            autoComplete="off"
            minLength={3}
            maxLength={200}
            defaultValue={fieldValue(state, "reason", "")}
            error={fieldError(state, "reason")}
          />
        </>
      )}
    </ActionForm>
  );
}
