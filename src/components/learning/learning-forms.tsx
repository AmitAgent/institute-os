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

const m = messages.homework;
type Option = { value: string; label: string };

/**
 * New homework or resource: type, title, text, due date, subject, classes or batches (checkboxes, 44 px rows), an
 * optional file, and "publish now". Mobile first. The server checks every choice and the file's bytes again.
 */
export function LearningItemForm({
  action,
  groups,
  subjects,
}: {
  action: FormAction;
  groups: Option[];
  subjects: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.create}
      pendingLabel={m.creating}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => {
        const chosen =
          state.status === "error"
            ? new Set(
                Object.entries(state.values)
                  .filter(([k]) => k === "groups")
                  .map(([, v]) => v),
              )
            : new Set(groups.length === 1 ? [groups[0]!.value] : []);
        return (
          <>
            <NativeSelect
              label={m.kind}
              name="kind"
              options={[
                { value: "homework", label: m.kinds.homework },
                { value: "resource", label: m.kinds.resource },
              ]}
              value={fieldValue(state, "kind", "homework")}
              error={fieldError(state, "kind")}
            />
            <FormField
              label={m.itemTitle}
              name="title"
              required
              maxLength={150}
              defaultValue={fieldValue(state, "title", "")}
              error={fieldError(state, "title")}
            />
            <div className="flex flex-col gap-1">
              <label htmlFor="learning-body" className="text-sm font-medium">
                {m.body}
              </label>
              <p className="text-sm text-ink-muted">{m.bodyHint}</p>
              <textarea
                id="learning-body"
                name="body"
                rows={5}
                maxLength={5000}
                defaultValue={fieldValue(state, "body", "")}
                className="rounded-control border border-line-strong bg-surface px-3 py-2 text-base text-ink"
              />
            </div>
            <FormField
              label={m.dueOn}
              name="dueOn"
              type="date"
              defaultValue={fieldValue(state, "dueOn", "")}
              error={fieldError(state, "dueOn")}
            />
            <NativeSelect
              label={m.subject}
              name="subjectId"
              required={false}
              options={subjects}
              placeholder={m.noSubject}
              value={fieldValue(state, "subjectId", "")}
              error={fieldError(state, "subjectId")}
            />
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">{m.groups}</legend>
              <p className="text-sm text-ink-muted">{m.groupsHint}</p>
              {groups.map((g) => (
                <label
                  key={g.value}
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-line-strong px-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft"
                >
                  <input
                    type="checkbox"
                    name="groups"
                    value={g.value}
                    defaultChecked={chosen.has(g.value)}
                    className="h-5 w-5"
                  />
                  <span className="text-wrap-name">{g.label}</span>
                </label>
              ))}
              {fieldError(state, "groups") ? (
                <p className="text-sm font-medium text-danger">
                  {fieldError(state, "groups")}
                </p>
              ) : null}
            </fieldset>
            <div className="flex flex-col gap-1">
              <label htmlFor="learning-file" className="text-sm font-medium">
                {m.file}
              </label>
              <p className="text-sm text-ink-muted">{m.fileHint}</p>
              <input
                id="learning-file"
                type="file"
                name="file"
                accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.pptx"
                className="min-h-11 text-base"
              />
            </div>
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" name="publish" className="h-5 w-5" />
              {m.publishNow}
            </label>
          </>
        );
      }}
    </ActionForm>
  );
}
