"use client";
import { useId } from "react";
import { fieldError, fieldValue } from "@/components/organisation/action-form";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";

const m = messages.students;

type Option = { value: string; label: string };

/** What a link form needs to show. The choices come from the server page so this browser code imports no database code. */
export type LinkFieldOptions = {
  relationships: Option[];
  areas: Option[];
};

export type LinkFieldValues = {
  relationshipType: string;
  isPrimaryContact: boolean;
  mayReceiveMessages: boolean;
  mayAppearInPromos: boolean;
  permittedAccess: string[];
};

/** A ticked box: what was just submitted if the submit failed, otherwise the saved value. */
const checked = (state: FormState, name: string, saved: boolean) =>
  state.status === "error" ? name in state.values : saved;

/**
 * The fields of a student-guardian link: relationship, contact preferences, and what the guardian may see once
 * verified. Used when linking a guardian, creating one for a student, and editing a link.
 */
export function LinkFields({
  state,
  options,
  values,
  warnOnRelationshipChange = false,
}: {
  state: FormState;
  options: LinkFieldOptions;
  values: LinkFieldValues;
  warnOnRelationshipChange?: boolean;
}) {
  const id = useId();
  const relationshipId = `${id}-relationship`;
  const error = fieldError(state, "relationshipType");
  const areaError = fieldError(state, "permittedAccess");
  return (
    <>
      <div className="flex flex-col gap-1">
        <label
          htmlFor={relationshipId}
          className="text-sm font-medium text-slate-900"
        >
          {m.relationship}
        </label>
        {warnOnRelationshipChange ? (
          <p className="text-sm text-slate-700">
            {m.relationshipChangeWarning}
          </p>
        ) : null}
        <select
          id={relationshipId}
          name="relationshipType"
          defaultValue={fieldValue(
            state,
            "relationshipType",
            values.relationshipType,
          )}
          aria-invalid={error ? true : undefined}
          className="min-h-11 w-full max-w-sm rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
        >
          <option value="">{m.chooseRelationship}</option>
          {options.relationships.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {error ? (
          <p className="text-sm font-medium text-red-800">{error}</p>
        ) : null}
      </div>

      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          name="isPrimaryContact"
          defaultChecked={checked(
            state,
            "isPrimaryContact",
            values.isPrimaryContact,
          )}
          className="size-5"
        />
        <span>{m.primaryContact}</span>
      </label>

      <div className="flex flex-col gap-1">
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            name="mayReceiveMessages"
            defaultChecked={checked(
              state,
              "mayReceiveMessages",
              values.mayReceiveMessages,
            )}
            className="size-5"
          />
          <span>{m.mayReceiveMessages}</span>
        </label>
        <p className="text-sm text-slate-700">{m.mayReceiveMessagesHint}</p>
      </div>

      <div className="flex flex-col gap-1">
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            name="mayAppearInPromos"
            defaultChecked={checked(
              state,
              "mayAppearInPromos",
              values.mayAppearInPromos,
            )}
            className="size-5"
          />
          <span>{m.mayAppearInPromos}</span>
        </label>
        <p className="text-sm text-slate-700">{m.mayAppearInPromosHint}</p>
      </div>

      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium text-slate-900">
          {m.permittedAccessLegend}
        </legend>
        <div className="flex flex-wrap gap-x-6">
          {options.areas.map((area) => (
            <label
              key={area.value}
              className="flex min-h-11 items-center gap-2"
            >
              <input
                type="checkbox"
                name="permittedAccess"
                value={area.value}
                defaultChecked={values.permittedAccess.includes(area.value)}
                className="size-5"
              />
              <span>{area.label}</span>
            </label>
          ))}
        </div>
        {areaError ? (
          <p className="text-sm font-medium text-red-800">{areaError}</p>
        ) : null}
      </fieldset>
    </>
  );
}
