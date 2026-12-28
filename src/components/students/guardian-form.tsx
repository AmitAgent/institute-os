"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import {
  LinkFields,
  type LinkFieldOptions,
  type LinkFieldValues,
} from "@/components/students/link-fields";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.students;

/**
 * Add or edit a guardian. Passing `guardianId` makes it an edit. Passing `studentId` (with link options) makes
 * it "add a guardian for this student": the new guardian is linked to that student, still unverified.
 */
export function GuardianForm({
  action,
  guardianId,
  studentId,
  fullName = "",
  phone = "",
  email = "",
  linkOptions,
  linkDefaults,
}: {
  action: FormAction;
  guardianId?: string;
  studentId?: string;
  fullName?: string;
  phone?: string;
  email?: string;
  linkOptions?: LinkFieldOptions;
  linkDefaults?: LinkFieldValues;
}) {
  const editing = Boolean(guardianId);
  return (
    <ActionForm
      action={action}
      submitLabel={editing ? m.saveGuardian : m.createGuardian}
      pendingLabel={editing ? m.savingGuardian : m.creatingGuardian}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          {guardianId ? (
            <input type="hidden" name="guardianId" value={guardianId} />
          ) : null}
          {studentId ? (
            <input type="hidden" name="studentId" value={studentId} />
          ) : null}
          <FormField
            label={m.guardianFullName}
            name="fullName"
            autoComplete="off"
            required
            maxLength={100}
            defaultValue={fieldValue(state, "fullName", fullName)}
            error={fieldError(state, "fullName")}
          />
          <FormField
            label={m.phone}
            hint={m.phoneHint}
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            required
            maxLength={20}
            defaultValue={fieldValue(state, "phone", phone)}
            error={fieldError(state, "phone")}
          />
          <FormField
            label={m.guardianEmail}
            hint={m.guardianEmailHint}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            maxLength={254}
            defaultValue={fieldValue(state, "email", email)}
            error={fieldError(state, "email")}
          />
          {studentId && linkOptions && linkDefaults ? (
            <LinkFields
              state={state}
              options={linkOptions}
              values={linkDefaults}
            />
          ) : null}
        </>
      )}
    </ActionForm>
  );
}
