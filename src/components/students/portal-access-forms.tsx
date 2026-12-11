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
}: {
  action: FormAction;
  guardianId: string;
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
          <input type="hidden" name="guardianId" value={guardianId} />
          <FormField
            label={m.portalEmailLabel}
            hint={m.portalEmailHint}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            required
            maxLength={254}
            defaultValue={fieldValue(state, "email", "")}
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
}: {
  action: FormAction;
  guardianId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.portalRevoke}
      pendingLabel={m.portalRevoking}
      variant="danger"
      className="flex flex-col items-start gap-3"
    >
      <input type="hidden" name="guardianId" value={guardianId} />
    </ActionForm>
  );
}
