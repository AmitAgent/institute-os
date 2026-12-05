"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.students;

/** Add or edit a student. Passing `studentId` makes it an edit. The action does all the checking. */
export function StudentForm({
  action,
  studentId,
  fullName = "",
  dateOfBirth = "",
}: {
  action: FormAction;
  studentId?: string;
  fullName?: string;
  dateOfBirth?: string;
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
        </>
      )}
    </ActionForm>
  );
}
