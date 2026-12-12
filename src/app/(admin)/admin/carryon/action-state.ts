import "server-only";
import { CarryonError } from "@/modules/ai-carryon/errors";
import { messages } from "@/lib/messages";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";

/** A CarryON refusal in words, or the shared handling (field errors, access denied, unexpected). */
export function carryonFailure(error: unknown, form: FormData): FormState {
  if (error instanceof CarryonError)
    return {
      status: "error",
      message: messages.carryon.errors[error.reason],
      fieldErrors: {},
      values: {},
    };
  return failureState(error, form);
}
