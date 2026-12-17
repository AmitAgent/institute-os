"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.approvals;

export function DecideForm({
  action,
  requestId,
}: {
  action: FormAction;
  requestId: string;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      {(["approve", "reject"] as const).map((decision) => (
        <ActionForm
          key={decision}
          action={action}
          submitLabel={decision === "approve" ? m.approve : m.reject}
          pendingLabel={m.deciding}
          variant={decision === "approve" ? "primary" : "danger"}
          className="flex flex-col gap-2"
        >
          {(state) => (
            <>
              <input type="hidden" name="requestId" value={requestId} />
              <input type="hidden" name="decision" value={decision} />
              {decision === "reject" ? (
                <FormField
                  label={m.fieldNote}
                  name="note"
                  maxLength={500}
                  defaultValue={fieldValue(state, "note", "")}
                  error={fieldError(state, "note")}
                />
              ) : null}
            </>
          )}
        </ActionForm>
      ))}
    </div>
  );
}

export function CancelApprovalForm({
  action,
  requestId,
}: {
  action: FormAction;
  requestId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.cancel}
      pendingLabel={m.deciding}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {() => <input type="hidden" name="requestId" value={requestId} />}
    </ActionForm>
  );
}

export function ApprovalPolicyForm({
  action,
  active,
  allowSelfApproval,
  policyAction = "fee_structure.update",
  onLabel = m.policyOn,
  limit,
}: {
  action: FormAction;
  active: boolean;
  allowSelfApproval: boolean;
  policyAction?: string;
  onLabel?: string;
  /** Rupees text, for policies with a limit (concessions). Undefined: no limit field. */
  limit?: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.savePolicy}
      pendingLabel={m.savingPolicy}
      className="flex max-w-2xl flex-col gap-3"
    >
      {() => (
        <>
          <input type="hidden" name="policyAction" value={policyAction} />
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              name="active"
              defaultChecked={active}
              className="h-5 w-5"
            />
            <span>{onLabel}</span>
          </label>
          {limit !== undefined ? (
            <FormField
              label={messages.concessions.policyLimit}
              hint={messages.concessions.policyLimitHint}
              name="limit"
              inputMode="decimal"
              maxLength={20}
              defaultValue={limit}
            />
          ) : null}
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              name="allowSelfApproval"
              defaultChecked={allowSelfApproval}
              className="h-5 w-5"
            />
            <span>{m.policySelf}</span>
          </label>
        </>
      )}
    </ActionForm>
  );
}
