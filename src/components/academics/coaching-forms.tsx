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

const m = messages.coaching;
const a = messages.academics;

type Option = { value: string; label: string };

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
  placeholder: string;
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
        <option value="">{placeholder}</option>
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

/** Add a course (with `pairs`) or rename one (with `current` and `courseId`). */
export function CourseForm({
  action,
  pairs,
  courseId,
  current,
}: {
  action: FormAction;
  pairs?: Option[];
  courseId?: string;
  current?: { name: string };
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={courseId ? m.saveCourse : m.createCourse}
      pendingLabel={a.saving}
    >
      {(state) => (
        <>
          {courseId ? (
            <input type="hidden" name="courseId" value={courseId} />
          ) : null}
          {pairs ? (
            <Select
              label={a.program}
              name="branchProgramId"
              options={pairs}
              placeholder={a.chooseProgram}
              value={fieldValue(state, "branchProgramId", "")}
              error={fieldError(state, "branchProgramId")}
            />
          ) : null}
          <FormField
            label={m.courseName}
            name="name"
            required
            maxLength={50}
            autoComplete="off"
            defaultValue={fieldValue(state, "name", current?.name ?? "")}
            error={fieldError(state, "name")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Add a batch to a course (`courseId`) or change one (`batchId` and `current`). */
export function BatchForm({
  action,
  courseId,
  batchId,
  current,
}: {
  action: FormAction;
  courseId?: string;
  batchId?: string;
  current?: { name: string; capacity: number | null; slots: string };
}) {
  const slotsId = useId();
  return (
    <ActionForm
      action={action}
      submitLabel={batchId ? m.saveBatch : m.createBatch}
      pendingLabel={a.saving}
    >
      {(state) => {
        const slotsError = fieldError(state, "slots");
        const hintId = `${slotsId}-hint`;
        return (
          <>
            {courseId ? (
              <input type="hidden" name="courseId" value={courseId} />
            ) : null}
            {batchId ? (
              <input type="hidden" name="batchId" value={batchId} />
            ) : null}
            <FormField
              label={m.batchName}
              name="name"
              required
              maxLength={50}
              autoComplete="off"
              defaultValue={fieldValue(state, "name", current?.name ?? "")}
              error={fieldError(state, "name")}
            />
            <FormField
              label={m.batchCapacity}
              hint={m.batchCapacityHint}
              name="capacity"
              type="number"
              inputMode="numeric"
              min={1}
              max={10000}
              defaultValue={fieldValue(
                state,
                "capacity",
                current?.capacity == null ? "" : String(current.capacity),
              )}
              error={fieldError(state, "capacity")}
            />
            <div className="flex flex-col gap-1">
              <label
                htmlFor={slotsId}
                className="text-sm font-medium text-slate-900"
              >
                {m.batchTimings}
              </label>
              <p id={hintId} className="text-sm text-slate-700">
                {m.batchTimingsHint}
              </p>
              <textarea
                id={slotsId}
                name="slots"
                required
                rows={5}
                spellCheck={false}
                aria-describedby={hintId}
                aria-invalid={slotsError ? true : undefined}
                defaultValue={fieldValue(state, "slots", current?.slots ?? "")}
                placeholder={
                  "Mon, Wed, Fri 07:00-08:30 Room A\nSat 10:00-12:00"
                }
                className="rounded-md border border-slate-500 bg-white px-3 py-2 font-mono text-base text-slate-900"
              />
              {slotsError ? (
                <p className="text-sm font-medium text-red-800">{slotsError}</p>
              ) : null}
            </div>
          </>
        );
      }}
    </ActionForm>
  );
}

/** Link one more subject of the course's program. */
export function SubjectLinkForm({
  action,
  courseId,
  subjects,
}: {
  action: FormAction;
  courseId: string;
  subjects: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.linkSubjectButton}
      pendingLabel={a.saving}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="courseId" value={courseId} />
          <Select
            label={m.linkSubject}
            name="subjectId"
            options={subjects}
            placeholder={m.chooseSubject}
            value={fieldValue(state, "subjectId", "")}
            error={fieldError(state, "subjectId")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** One small button that takes a subject off a course. */
export function UnlinkSubjectForm({
  action,
  courseId,
  subjectId,
  subjectName,
}: {
  action: FormAction;
  courseId: string;
  subjectId: string;
  subjectName: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={`${m.unlinkSubject} ${subjectName}`}
      pendingLabel={a.saving}
      variant="secondary"
      className="flex items-center gap-2"
    >
      <input type="hidden" name="courseId" value={courseId} />
      <input type="hidden" name="subjectId" value={subjectId} />
    </ActionForm>
  );
}
