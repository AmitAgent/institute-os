"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.applications;

/** The family's details. With `applicationId` it edits; without, it starts a new application (and may name a branch). */
export function ApplicationForm({
  action,
  applicationId,
  values,
  branches,
}: {
  action: FormAction;
  applicationId?: string;
  values?: {
    applicantName: string;
    dateOfBirth: string;
    guardianName: string;
    guardianPhone: string;
  };
  branches?: { id: string; name: string }[];
}) {
  const saved = values ?? {
    applicantName: "",
    dateOfBirth: "",
    guardianName: "",
    guardianPhone: "",
  };
  return (
    <ActionForm
      action={action}
      submitLabel={applicationId ? m.saveDetails : m.createApplication}
      pendingLabel={applicationId ? m.savingDetails : m.creatingApplication}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          {applicationId ? (
            <input type="hidden" name="applicationId" value={applicationId} />
          ) : null}
          <FormField
            label={m.childName}
            name="applicantName"
            autoComplete="off"
            required
            maxLength={100}
            defaultValue={fieldValue(
              state,
              "applicantName",
              saved.applicantName,
            )}
            error={fieldError(state, "applicantName")}
          />
          <FormField
            label={m.dateOfBirth}
            name="dateOfBirth"
            type="date"
            min="1990-01-01"
            autoComplete="off"
            defaultValue={fieldValue(state, "dateOfBirth", saved.dateOfBirth)}
            error={fieldError(state, "dateOfBirth")}
          />
          <FormField
            label={m.guardianName}
            name="guardianName"
            autoComplete="off"
            required
            maxLength={100}
            defaultValue={fieldValue(state, "guardianName", saved.guardianName)}
            error={fieldError(state, "guardianName")}
          />
          <FormField
            label={m.guardianPhone}
            hint={m.phoneHint}
            name="guardianPhone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            required
            maxLength={20}
            defaultValue={fieldValue(
              state,
              "guardianPhone",
              saved.guardianPhone,
            )}
            error={fieldError(state, "guardianPhone")}
          />
          {!applicationId && branches ? (
            <div className="flex flex-col gap-1">
              <label
                htmlFor="application-branch"
                className="text-sm font-medium text-slate-900"
              >
                {m.branchOptional}
              </label>
              <select
                id="application-branch"
                name="branchId"
                defaultValue={fieldValue(state, "branchId", "")}
                className="min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
              >
                <option value="">{m.branchNone}</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
              {fieldError(state, "branchId") ? (
                <p className="text-sm font-medium text-red-800">
                  {fieldError(state, "branchId")}
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </ActionForm>
  );
}
