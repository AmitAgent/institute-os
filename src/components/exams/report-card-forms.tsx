"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.reportCards;

/** A new term card: a name, the examinations (of one program), remark on or off, the term's attendance dates. */
export function TemplateForm({
  action,
  exams,
}: {
  action: FormAction;
  exams: { id: string; label: string }[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.save}
      pendingLabel={m.save}
      className="flex max-w-2xl flex-col gap-4"
    >
      {(state) => (
        <>
          <FormField
            label={m.name}
            name="name"
            required
            maxLength={80}
            defaultValue={fieldValue(state, "name", "")}
            error={fieldError(state, "name")}
          />
          <fieldset className="flex flex-col gap-2">
            <legend className="font-medium">{m.examinations}</legend>
            {exams.map((e) => (
              <label key={e.id} className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  name="examinationId"
                  value={e.id}
                  className="size-5"
                />
                <span>{e.label}</span>
              </label>
            ))}
            {fieldError(state, "examinationIds") ? (
              <p className="text-sm text-danger">
                {fieldError(state, "examinationIds")}
              </p>
            ) : null}
          </fieldset>
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              name="remarksEnabled"
              defaultChecked
              className="size-5"
            />
            <span>{m.remarksEnabled}</span>
          </label>
          <div className="flex flex-wrap gap-3">
            <FormField
              label={m.attendanceFrom}
              name="attendanceFrom"
              type="date"
              defaultValue={fieldValue(state, "attendanceFrom", "")}
              error={fieldError(state, "attendanceFrom")}
            />
            <FormField
              label={m.attendanceTo}
              name="attendanceTo"
              type="date"
              defaultValue={fieldValue(state, "attendanceTo", "")}
              error={fieldError(state, "attendanceTo")}
            />
          </div>
        </>
      )}
    </ActionForm>
  );
}

/** A button with hidden fields: generate, generate again, archive. */
export function HiddenButtonForm({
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
      pendingLabel={label}
      variant={variant}
      className="flex flex-col items-start gap-2"
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </ActionForm>
  );
}

/** One student's remark for this card. */
export function RemarkForm({
  action,
  hidden,
  remark,
  studentName,
}: {
  action: FormAction;
  hidden: Record<string, string>;
  remark: string | null;
  studentName: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveRemark}
      pendingLabel={m.saveRemark}
      variant="secondary"
      className="flex w-full flex-col items-start gap-2"
    >
      {(state) => (
        <>
          {Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <label className="flex w-full flex-col gap-1 text-sm">
            <span className="sr-only">
              {m.remark}: {studentName}
            </span>
            <textarea
              name="remark"
              maxLength={400}
              rows={2}
              defaultValue={fieldValue(state, "remark", remark ?? "")}
              className="w-full rounded-control border border-line-strong p-2 text-base bg-surface"
            />
          </label>
        </>
      )}
    </ActionForm>
  );
}
