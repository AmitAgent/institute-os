"use client";
import { useId } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { messages } from "@/lib/messages";

const m = messages.admissions;

/**
 * Change an enquiry's status. The action re-checks the permission and the enquiry's branch before it saves.
 * The choices come in as props from the server page so this browser code imports nothing from the database layer.
 */
export function EnquiryStatusForm({
  action,
  enquiryId,
  status,
  options,
}: {
  action: FormAction;
  enquiryId: string;
  status: string;
  options: { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <ActionForm
      action={action}
      submitLabel={m.statusSave}
      pendingLabel={m.statusSaving}
      className="flex max-w-sm flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="enquiryId" value={enquiryId} />
          <div className="flex flex-col gap-1">
            <label htmlFor={id} className="text-sm font-medium text-slate-900">
              {m.statusLabel}
            </label>
            <select
              id={id}
              name="status"
              defaultValue={fieldValue(state, "status", status)}
              className="min-h-11 w-full rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
            >
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {fieldError(state, "status") ? (
              <p className="text-sm font-medium text-red-800">
                {fieldError(state, "status")}
              </p>
            ) : null}
          </div>
        </>
      )}
    </ActionForm>
  );
}
