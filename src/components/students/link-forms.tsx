"use client";
import { useId } from "react";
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
import { messages } from "@/lib/messages";

const m = messages.students;

/** Link an existing guardian to a student. The link starts unverified and grants nothing. */
export function LinkExistingForm({
  action,
  studentId,
  guardianId,
  options,
  defaults,
}: {
  action: FormAction;
  studentId: string;
  guardianId: string;
  options: LinkFieldOptions;
  defaults: LinkFieldValues;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.linkButton}
      pendingLabel={m.linkingButton}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="studentId" value={studentId} />
          <input type="hidden" name="guardianId" value={guardianId} />
          <LinkFields state={state} options={options} values={defaults} />
        </>
      )}
    </ActionForm>
  );
}

/** Change a link's relationship, contact preferences and permitted areas. */
export function EditLinkForm({
  action,
  linkId,
  options,
  values,
  verified,
}: {
  action: FormAction;
  linkId: string;
  options: LinkFieldOptions;
  values: LinkFieldValues;
  verified: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveLink}
      pendingLabel={m.savingLink}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="linkId" value={linkId} />
          <LinkFields
            state={state}
            options={options}
            values={values}
            warnOnRelationshipChange={verified}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Staff confirm the relationship. This is the only step that gives a link any access. */
export function VerifyLinkForm({
  action,
  linkId,
  methods,
  restoring,
}: {
  action: FormAction;
  linkId: string;
  methods: { value: string; label: string }[];
  restoring: boolean;
}) {
  const id = useId();
  return (
    <ActionForm
      action={action}
      submitLabel={restoring ? m.verifyRestoreButton : m.verifyButton}
      pendingLabel={m.verifying}
      className="flex max-w-sm flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="linkId" value={linkId} />
          <div className="flex flex-col gap-1">
            <label htmlFor={id} className="text-sm font-medium text-slate-900">
              {m.verifyMethod}
            </label>
            <select
              id={id}
              name="method"
              defaultValue={fieldValue(state, "method", "")}
              className="min-h-11 w-full rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
            >
              <option value="">{m.chooseMethod}</option>
              {methods.map((method) => (
                <option key={method.value} value={method.value}>
                  {method.label}
                </option>
              ))}
            </select>
            {fieldError(state, "method") ? (
              <p className="text-sm font-medium text-red-800">
                {fieldError(state, "method")}
              </p>
            ) : null}
          </div>
        </>
      )}
    </ActionForm>
  );
}

/** Withdraw a link's access. A reason is required and goes in the activity log. */
export function RevokeLinkForm({
  action,
  linkId,
}: {
  action: FormAction;
  linkId: string;
}) {
  const id = useId();
  return (
    <ActionForm
      action={action}
      variant="danger"
      submitLabel={m.revokeButton}
      pendingLabel={m.revoking}
      className="flex max-w-sm flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="linkId" value={linkId} />
          <div className="flex flex-col gap-1">
            <label htmlFor={id} className="text-sm font-medium text-slate-900">
              {m.revokeReason}
            </label>
            <p className="text-sm text-slate-700">{m.revokeReasonHint}</p>
            <input
              id={id}
              name="reason"
              type="text"
              maxLength={200}
              autoComplete="off"
              defaultValue={fieldValue(state, "reason", "")}
              className="min-h-11 w-full rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
            />
            {fieldError(state, "reason") ? (
              <p className="text-sm font-medium text-red-800">
                {fieldError(state, "reason")}
              </p>
            ) : null}
          </div>
        </>
      )}
    </ActionForm>
  );
}
