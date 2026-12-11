import type { AudienceInput } from "./validators";

const TARGETED = [
  "branch",
  "program",
  "class",
  "section",
  "batch",
  "guardian",
] as const;

/**
 * Audiences from the notice form: a ticked `institute` box, and multi-selects named after each kind holding ids.
 * The values are only ever used through `audienceSchema` and the service's own checks.
 */
export function audiencesFromForm(form: FormData): AudienceInput[] {
  const audiences: AudienceInput[] = [];
  if (form.get("institute") === "on") audiences.push({ scope: "institute" });
  for (const scope of TARGETED) {
    for (const value of form.getAll(scope)) {
      if (typeof value === "string" && value !== "") {
        audiences.push({ scope, targetId: value });
      }
    }
  }
  return audiences;
}
