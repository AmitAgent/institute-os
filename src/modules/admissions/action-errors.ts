import "server-only";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";
import { EnquiryNotFoundError } from "./errors";

/** Staff actions: known problems get their own message, anything else goes through the shared safe handler. */
export function enquiryFailureState(
  error: unknown,
  form?: FormData,
): FormState {
  if (error instanceof EnquiryNotFoundError) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: {},
      values: {},
    };
  }
  return failureState(error, form);
}
