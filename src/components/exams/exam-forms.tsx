"use client";
import { NativeSelect } from "@/components/attendance/attendance-forms";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.exams;
type Option = { value: string; label: string };

/** A one-button form carrying hidden ids: archive, remove, approve, publish. */
export function ButtonForm({
  action,
  hidden,
  label,
  pendingLabel,
  variant = "secondary",
}: {
  action: FormAction;
  hidden: Record<string, string>;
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
      className="flex flex-col items-start gap-2"
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </ActionForm>
  );
}

export function GradeScaleForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveScale}
      pendingLabel={m.savingScale}
      variant="secondary"
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <FormField
            label={m.scaleName}
            name="name"
            required
            maxLength={80}
            defaultValue={fieldValue(state, "name", "")}
            error={fieldError(state, "name")}
          />
          <FormField
            label={m.passPercent}
            hint={m.passPercentHint}
            name="passPercent"
            inputMode="decimal"
            required
            defaultValue={fieldValue(state, "passPercent", "33")}
            error={fieldError(state, "passPercent")}
          />
          <div className="flex flex-col gap-1">
            <label
              htmlFor="scale-bands"
              className="text-sm font-medium text-ink"
            >
              {m.bands}
            </label>
            <p id="scale-bands-hint" className="text-sm text-ink-muted">
              {m.bandsHint}
            </p>
            <textarea
              id="scale-bands"
              name="bands"
              rows={8}
              required
              aria-describedby="scale-bands-hint"
              aria-invalid={fieldError(state, "bands") ? true : undefined}
              defaultValue={fieldValue(state, "bands", "")}
              className="rounded-control border border-line-strong p-3 num text-base bg-surface"
            />
            {fieldError(state, "bands") ? (
              <p className="text-sm font-medium text-danger">
                {fieldError(state, "bands")}
              </p>
            ) : null}
          </div>
        </>
      )}
    </ActionForm>
  );
}

export type ExamFormValues = {
  examId?: string;
  kind?: string;
  category: string;
  name: string;
  classId?: string;
  academicYearId?: string;
  batchId?: string;
  gradeScaleId: string;
  startsOn: string;
  endsOn: string;
};

/** New examination (all fields) or edit (type, name, scale and dates; the class or batch never changes). */
export function ExamForm({
  action,
  categories,
  scales,
  targets,
  initial,
}: {
  action: FormAction;
  categories: Option[];
  scales: Option[];
  targets?: { classes: Option[]; years: Option[]; batches: Option[] };
  initial: ExamFormValues;
}) {
  const editing = initial.examId !== undefined;
  return (
    <ActionForm
      action={action}
      submitLabel={editing ? m.saveExam : m.createExam}
      pendingLabel={editing ? m.savingExam : m.creatingExam}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          {editing ? (
            <input type="hidden" name="examId" value={initial.examId} />
          ) : null}
          {targets ? (
            <NativeSelect
              label={m.kind}
              name="kind"
              options={[
                { value: "school", label: m.kinds.school },
                { value: "coaching", label: m.kinds.coaching },
              ]}
              value={fieldValue(state, "kind", initial.kind ?? "school")}
              error={fieldError(state, "kind")}
            />
          ) : null}
          <NativeSelect
            label={m.category}
            hint={m.categoryHint}
            name="category"
            options={categories}
            placeholder={m.choose}
            value={fieldValue(state, "category", initial.category)}
            error={fieldError(state, "category")}
          />
          <FormField
            label={m.name}
            name="name"
            required
            maxLength={120}
            defaultValue={fieldValue(state, "name", initial.name)}
            error={fieldError(state, "name")}
          />
          {targets ? (
            <>
              <NativeSelect
                label={m.schoolClass}
                name="classId"
                required={false}
                options={targets.classes}
                placeholder={m.choose}
                value={fieldValue(state, "classId", initial.classId ?? "")}
                error={fieldError(state, "classId")}
              />
              <NativeSelect
                label={m.academicYear}
                name="academicYearId"
                required={false}
                options={targets.years}
                placeholder={m.choose}
                value={fieldValue(
                  state,
                  "academicYearId",
                  initial.academicYearId ?? "",
                )}
                error={fieldError(state, "academicYearId")}
              />
              <NativeSelect
                label={m.batch}
                name="batchId"
                required={false}
                options={targets.batches}
                placeholder={m.choose}
                value={fieldValue(state, "batchId", initial.batchId ?? "")}
                error={fieldError(state, "batchId")}
              />
            </>
          ) : null}
          <NativeSelect
            label={m.scale}
            name="gradeScaleId"
            options={scales}
            placeholder={m.choose}
            value={fieldValue(state, "gradeScaleId", initial.gradeScaleId)}
            error={fieldError(state, "gradeScaleId")}
          />
          <div className="grid grid-cols-2 gap-3">
            <FormField
              label={m.startsOn}
              name="startsOn"
              type="date"
              defaultValue={fieldValue(state, "startsOn", initial.startsOn)}
              error={fieldError(state, "startsOn")}
            />
            <FormField
              label={m.endsOn}
              name="endsOn"
              type="date"
              defaultValue={fieldValue(state, "endsOn", initial.endsOn)}
              error={fieldError(state, "endsOn")}
            />
          </div>
        </>
      )}
    </ActionForm>
  );
}

/** Add a paper (with a subject choice) or edit one (marks fixed once marks exist; the date can always change). */
export function PaperForm({
  action,
  examId,
  paper,
  subjects,
  locked = false,
}: {
  action: FormAction;
  examId: string;
  paper?: { id: string; maxMarks: string; passMarks: string; heldOn: string };
  subjects?: Option[];
  locked?: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={paper ? m.savePaper : m.addPaper}
      pendingLabel={paper ? m.savingPaper : m.addingPaper}
      variant="secondary"
      className="flex flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="examId" value={examId} />
          {paper ? (
            <input type="hidden" name="paperId" value={paper.id} />
          ) : null}
          {subjects ? (
            <NativeSelect
              label={m.subject}
              name="subjectId"
              options={subjects}
              placeholder={m.choose}
              value={fieldValue(state, "subjectId", "")}
              error={fieldError(state, "subjectId")}
            />
          ) : null}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <FormField
              label={m.maxMarks}
              name="maxMarks"
              inputMode="decimal"
              required
              readOnly={locked}
              defaultValue={fieldValue(
                state,
                "maxMarks",
                paper?.maxMarks ?? "",
              )}
              error={fieldError(state, "maxMarks")}
            />
            <FormField
              label={m.passMarks}
              hint={m.passMarksHint}
              name="passMarks"
              inputMode="decimal"
              readOnly={locked}
              defaultValue={fieldValue(
                state,
                "passMarks",
                paper?.passMarks ?? "",
              )}
              error={fieldError(state, "passMarks")}
            />
            <FormField
              label={m.heldOn}
              name="heldOn"
              type="date"
              defaultValue={fieldValue(state, "heldOn", paper?.heldOn ?? "")}
              error={fieldError(state, "heldOn")}
            />
          </div>
          {locked ? (
            <p className="text-sm text-ink-muted">{m.paperLocked}</p>
          ) : null}
        </>
      )}
    </ActionForm>
  );
}
