import { OnlinePaymentError } from "@/modules/finance/online";
import "server-only";
import { messages } from "@/lib/messages";
import { ApprovalError } from "@/modules/tasks-approvals/approvals";
import { ApprovalRequiredError } from "@/modules/tasks-approvals/policies";
import { ZodError } from "zod";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { failureState } from "@/modules/organisation/action-errors";
import type { FormState } from "@/modules/organisation/form-state";
import {
  AllocationExceedsInvoiceError,
  AllocationExceedsPaymentError,
  IdempotencyKeyReusedError,
  InvoiceCancelledError,
  InvoiceHasAllocationsError,
  PaymentDateInvalidError,
  PaymentReversedError,
  DuplicateFeeHeadError,
  DuplicateFeeStructureError,
  FeeAccountInactiveError,
  FeePairUnavailableError,
  FeePeriodInvalidError,
  FeeStructureConflictError,
  FeeTargetMismatchError,
  FinanceArchivedError,
  FinanceNotFoundError,
  InvoiceHasAdjustmentsError,
  PaymentHasRefundsError,
} from "@/modules/finance/errors";
import { MoneyOutError } from "@/modules/finance/refunds";
import { ExpenseError } from "@/modules/finance/expenses";
import { ConcessionError } from "@/modules/finance/concessions";
import { ReportRangeError } from "@/modules/finance/reports";
import { UploadRejectedError } from "@/modules/files/files";

/**
 * Turns anything a finance service throws into something safe to show. Known problems get their own message. Anything
 * unexpected is shown as a generic message and logged as its kind and PostgreSQL code only: the raw error can carry
 * amounts and other values from the SQL parameters, and financial data stays out of logs.
 */
export function feesFailureState(error: unknown, form?: FormData): FormState {
  const values = typedValues(form);
  if (error instanceof ZodError) {
    // An allocation's amount arrives as lines[0].amount: show it beside the "amount" field.
    const issues = error.issues.map((issue) =>
      issue.path[0] === "lines" && issue.path.length > 1
        ? { ...issue, path: [String(issue.path[issue.path.length - 1])] }
        : issue,
    );
    return failureState(new ZodError(issues), form);
  }
  if (error instanceof AccessDeniedError) return failureState(error, form);
  if (error instanceof ApprovalRequiredError)
    return { status: "error", message: error.message, fieldErrors: {}, values };
  if (error instanceof ApprovalError)
    return {
      status: "error",
      message: messages.approvals.errors[error.reason],
      fieldErrors: {},
      values,
    };
  const field =
    error instanceof DuplicateFeeHeadError
      ? "name"
      : error instanceof FeeTargetMismatchError
        ? error.field
        : error instanceof FeePairUnavailableError
          ? "branchProgramId"
          : error instanceof FeePeriodInvalidError
            ? "period"
            : error instanceof PaymentDateInvalidError
              ? "receivedOn"
              : error instanceof AllocationExceedsInvoiceError ||
                  error instanceof AllocationExceedsPaymentError
                ? "amount"
                : null;
  if (
    error instanceof DuplicateFeeHeadError ||
    error instanceof DuplicateFeeStructureError ||
    error instanceof FeePairUnavailableError ||
    error instanceof FeeTargetMismatchError ||
    error instanceof FinanceArchivedError ||
    error instanceof FinanceNotFoundError ||
    error instanceof FeeAccountInactiveError ||
    error instanceof FeePeriodInvalidError ||
    error instanceof FeeStructureConflictError ||
    error instanceof IdempotencyKeyReusedError ||
    error instanceof PaymentDateInvalidError ||
    error instanceof AllocationExceedsInvoiceError ||
    error instanceof AllocationExceedsPaymentError ||
    error instanceof InvoiceCancelledError ||
    error instanceof InvoiceHasAllocationsError ||
    error instanceof PaymentReversedError ||
    error instanceof InvoiceHasAdjustmentsError ||
    error instanceof PaymentHasRefundsError ||
    error instanceof MoneyOutError ||
    error instanceof OnlinePaymentError ||
    error instanceof ExpenseError ||
    error instanceof ConcessionError ||
    error instanceof UploadRejectedError ||
    error instanceof ReportRangeError
  ) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: field ? { [field]: error.message } : {},
      values,
    };
  }
  console.error("[fees] unexpected error", safeErrorSummary(error));
  return {
    status: "error",
    message: "Something went wrong. Please try again.",
    fieldErrors: {},
    values,
  };
}

function typedValues(form?: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  if (!form) return values;
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") values[key] = value;
  }
  return values;
}
