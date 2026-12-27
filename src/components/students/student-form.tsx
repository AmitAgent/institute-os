"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/input";
import { messages } from "@/lib/messages";

const m = messages.students;

/** Add or edit a student. Passing `studentId` makes it an edit. The action does all the checking. */
export function StudentForm({
  action,
  studentId,
  fullName = "",
  dateOfBirth = "",
  gender = "",
}: {
  action: FormAction;
  studentId?: string;
  fullName?: string;
  dateOfBirth?: string;
  gender?: string;
}) {
  const editing = Boolean(studentId);
  return (
    <ActionForm
      action={action}
      submitLabel={editing ? m.saveStudent : m.createStudent}
      pendingLabel={editing ? m.savingStudent : m.creatingStudent}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          {studentId ? (
            <input type="hidden" name="studentId" value={studentId} />
          ) : null}
          <FormField
            label={m.fullName}
            name="fullName"
            autoComplete="off"
            required
            maxLength={100}
            defaultValue={fieldValue(state, "fullName", fullName)}
            error={fieldError(state, "fullName")}
          />
          <FormField
            label={m.dateOfBirth}
            hint={m.dateOfBirthHint}
            name="dateOfBirth"
            type="date"
            min="1990-01-01"
            autoComplete="off"
            defaultValue={fieldValue(state, "dateOfBirth", dateOfBirth)}
            error={fieldError(state, "dateOfBirth")}
          />
          <label className="flex flex-col gap-1 text-sm font-medium">
            {m.gender}
            <Select
              name="gender"
              defaultValue={fieldValue(state, "gender", gender)}
              className="max-w-xs font-normal"
            >
              <option value="">{m.genderNone}</option>
              {Object.entries(m.genders).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
        </>
      )}
    </ActionForm>
  );
}
