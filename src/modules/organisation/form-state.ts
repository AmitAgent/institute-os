/**
 * What a form action hands back to its form (React `useActionState`). Plain data only, so the browser
 * code can import this file without pulling in any server module.
 */
export type FormState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      /** Messages keyed by field name, shown next to the field. */
      fieldErrors: Record<string, string>;
      /** What the person typed, so the form can keep it (React clears a form after an action). */
      values: Record<string, string>;
    }
  | { status: "success"; message: string };

export const IDLE_FORM_STATE: FormState = { status: "idle" };

export const successState = (message: string): FormState => ({
  status: "success",
  message,
});
