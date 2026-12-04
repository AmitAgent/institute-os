"use client";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "./action-form";

const m = messages.organisation;

export type ProgramFormValues = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  academicModel: "school" | "coaching";
};

const controlClass =
  "w-full rounded-md border border-slate-500 bg-white px-3 py-2 text-base text-slate-900";

/** Create (no `program`) or edit (with `program`). Code and academic model are chosen once, at creation. */
export function ProgramForm({
  action,
  program,
}: {
  action: FormAction;
  program?: ProgramFormValues;
}) {
  const editing = Boolean(program);
  return (
    <ActionForm
      action={action}
      submitLabel={editing ? m.saveProgram : m.createProgram}
      pendingLabel={m.saving}
    >
      {(state) => (
        <>
          {program ? (
            <input type="hidden" name="programId" value={program.id} />
          ) : null}
          {program ? (
            <p className="text-sm text-slate-700">
              {m.code}: <span className="font-mono">{program.code}</span>.{" "}
              {m.academicModel}:{" "}
              {program.academicModel === "school"
                ? m.modelSchoolShort
                : m.modelCoachingShort}
              . {m.codeFixed}
            </p>
          ) : (
            <>
              <FormField
                label={m.code}
                hint={m.codeHint}
                name="code"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                required
                maxLength={32}
                defaultValue={fieldValue(state, "code", "")}
                error={fieldError(state, "code")}
              />
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="academicModel"
                  className="text-sm font-medium text-slate-900"
                >
                  {m.academicModel}
                </label>
                <p className="text-sm text-slate-700">{m.academicModelHint}</p>
                <select
                  id="academicModel"
                  name="academicModel"
                  required
                  className={controlClass}
                  defaultValue={fieldValue(state, "academicModel", "")}
                  aria-invalid={
                    fieldError(state, "academicModel") ? true : undefined
                  }
                >
                  <option value="" disabled>
                    {m.chooseModel}
                  </option>
                  <option value="school">{m.modelSchool}</option>
                  <option value="coaching">{m.modelCoaching}</option>
                </select>
                {fieldError(state, "academicModel") ? (
                  <p className="text-sm font-medium text-red-800">
                    {fieldError(state, "academicModel")}
                  </p>
                ) : null}
              </div>
            </>
          )}
          <FormField
            label={m.name}
            name="name"
            required
            maxLength={100}
            defaultValue={fieldValue(state, "name", program?.name ?? "")}
            error={fieldError(state, "name")}
          />
          <div className="flex flex-col gap-1">
            <label
              htmlFor="description"
              className="text-sm font-medium text-slate-900"
            >
              {m.description}
            </label>
            <textarea
              id="description"
              name="description"
              rows={3}
              maxLength={500}
              className={controlClass}
              defaultValue={fieldValue(
                state,
                "description",
                program?.description ?? "",
              )}
            />
            {fieldError(state, "description") ? (
              <p className="text-sm font-medium text-red-800">
                {fieldError(state, "description")}
              </p>
            ) : null}
          </div>
        </>
      )}
    </ActionForm>
  );
}
