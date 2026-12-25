import "server-only";
import { revalidatePath } from "next/cache";
import { messages } from "@/lib/messages";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { HelperNotFoundError } from "./helpers";
import { SuperInputError } from "./input";
import { InstituteNotFoundError } from "./institutes";

/** Shared by the super admin actions (Phase 84). Each action still asks for the provider itself, first. */
const m = messages.superAdmin;

/** Fields whose text must never go back to the browser. */
const SECRET = new Set(["ownerPassword"]);

export const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};
export const ticked = (form: FormData, name: string) =>
  field(form, name) === "yes";

export async function formOutcome(
  form: FormData,
  done: string,
  work: () => Promise<unknown>,
): Promise<FormState> {
  try {
    await work();
  } catch (error) {
    const input = error instanceof SuperInputError ? error : null;
    const known =
      input ??
      (error instanceof HelperNotFoundError ? error : null) ??
      (error instanceof InstituteNotFoundError ? new Error(m.notFound) : null);
    if (!known)
      console.error("super_admin_failed", (error as Error)?.name ?? "unknown");
    const fieldErrors = input?.fieldErrors ?? {};
    const values: Record<string, string> = {};
    for (const [key, value] of form)
      if (typeof value === "string" && !SECRET.has(key)) values[key] = value;
    return {
      status: "error",
      message: Object.keys(fieldErrors).length
        ? m.checkFields
        : (known?.message ?? m.failed),
      fieldErrors,
      values,
    };
  }
  revalidatePath("/super", "layout");
  return successState(done);
}
