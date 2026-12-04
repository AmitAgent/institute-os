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

export type BranchFormValues = {
  id?: string;
  code: string;
  name: string;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
};

const EMPTY: BranchFormValues = {
  code: "",
  name: "",
  addressLine: null,
  city: null,
  state: null,
  postalCode: null,
  contactPhone: null,
  contactEmail: null,
};

/** Create (no `branch`) or edit (with `branch`). The code is only typed once, at creation. */
export function BranchForm({
  action,
  branch,
}: {
  action: FormAction;
  branch?: BranchFormValues;
}) {
  const saved = branch ?? EMPTY;
  const editing = Boolean(branch);
  return (
    <ActionForm
      action={action}
      submitLabel={editing ? m.saveBranch : m.createBranch}
      pendingLabel={m.saving}
    >
      {(state) => (
        <>
          {branch?.id ? (
            <input type="hidden" name="branchId" value={branch.id} />
          ) : null}
          {editing ? (
            <p className="text-sm text-slate-700">
              {m.code}: <span className="font-mono">{saved.code}</span>.{" "}
              {m.codeFixed}
            </p>
          ) : (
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
          )}
          <FormField
            label={m.name}
            name="name"
            required
            maxLength={100}
            defaultValue={fieldValue(state, "name", saved.name)}
            error={fieldError(state, "name")}
          />
          <FormField
            label={m.addressLine}
            name="addressLine"
            maxLength={200}
            autoComplete="off"
            defaultValue={fieldValue(
              state,
              "addressLine",
              saved.addressLine ?? "",
            )}
            error={fieldError(state, "addressLine")}
          />
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField
              label={m.city}
              name="city"
              maxLength={80}
              defaultValue={fieldValue(state, "city", saved.city ?? "")}
              error={fieldError(state, "city")}
            />
            <FormField
              label={m.state}
              name="state"
              maxLength={80}
              defaultValue={fieldValue(state, "state", saved.state ?? "")}
              error={fieldError(state, "state")}
            />
            <FormField
              label={m.postalCode}
              name="postalCode"
              maxLength={10}
              inputMode="text"
              defaultValue={fieldValue(
                state,
                "postalCode",
                saved.postalCode ?? "",
              )}
              error={fieldError(state, "postalCode")}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label={m.contactPhone}
              name="contactPhone"
              type="tel"
              maxLength={20}
              defaultValue={fieldValue(
                state,
                "contactPhone",
                saved.contactPhone ?? "",
              )}
              error={fieldError(state, "contactPhone")}
            />
            <FormField
              label={m.contactEmail}
              name="contactEmail"
              type="email"
              maxLength={254}
              defaultValue={fieldValue(
                state,
                "contactEmail",
                saved.contactEmail ?? "",
              )}
              error={fieldError(state, "contactEmail")}
            />
          </div>
        </>
      )}
    </ActionForm>
  );
}
