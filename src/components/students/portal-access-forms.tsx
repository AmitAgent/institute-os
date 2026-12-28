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

/** Give a verified guardian a parent-portal login (Phase 19A.1). The server sends the setup email. */
export function CreatePortalAccessForm({
  action,
  guardianId,
  hiddenName = "guardianId",
  email = "",
}: {
  action: FormAction;
  /** The guardian's id, or the student's (Phase 47) with `hiddenName="studentId"`. */
  guardianId: string;
  hiddenName?: string;
  /** Filled in beforehand, for staff to check. */
  email?: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.portalCreate}
      pendingLabel={m.portalCreating}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name={hiddenName} value={guardianId} />
          <FormField
            label={
              hiddenName === "studentId"
                ? m.portalStudentEmailLabel
                : m.portalEmailLabel
            }
            hint={m.portalEmailHint}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            required
            maxLength={254}
            defaultValue={fieldValue(state, "email", email)}
            error={fieldError(state, "email")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function RevokePortalAccessForm({
  action,
  guardianId,
  hiddenName = "guardianId",
}: {
  action: FormAction;
  guardianId: string;
  hiddenName?: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.portalRevoke}
      pendingLabel={m.portalRevoking}
      variant="danger"
      className="flex flex-col items-start gap-3"
    >
      <input type="hidden" name={hiddenName} value={guardianId} />
    </ActionForm>
  );
}
