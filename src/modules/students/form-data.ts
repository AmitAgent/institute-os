import type { LinkDetailsInput } from "./validators";

/** A text field from a submitted form, or undefined if it is missing or is a file. */
export const formText = (form: FormData, key: string): string | undefined => {
  const value = form.get(key);
  return typeof value === "string" ? value : undefined;
};

/**
 * The link fields of a submitted form. A ticked checkbox arrives as "on" and an unticked one is absent, so
 * absent means no. The values are only ever read through `linkDetailsSchema`, which refuses anything not in its lists.
 */
export function linkDetailsFromForm(form: FormData): LinkDetailsInput {
  return {
    relationshipType: formText(form, "relationshipType") as never,
    isPrimaryContact: form.get("isPrimaryContact") === "on",
    mayReceiveMessages: form.get("mayReceiveMessages") === "on",
    mayAppearInPromos: form.get("mayAppearInPromos") === "on",
    permittedAccess: form
      .getAll("permittedAccess")
      .filter((value): value is string => typeof value === "string") as never,
  };
}
