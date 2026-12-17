/** Errors the finance services throw. Messages are written for the person using the screen and never carry amounts. */
export type FinanceKind =
  | "fee head"
  | "fee structure"
  | "fee account"
  | "invoice"
  | "payment"
  | "allocation"
  | "concession";

/** Missing, another institute's, or outside the person's branches. One answer for all of them. */
export class FinanceNotFoundError extends Error {
  constructor(readonly kind: FinanceKind) {
    super(`That ${kind} was not found in this institute.`);
    this.name = "FinanceNotFoundError";
  }
}

export class FinanceArchivedError extends Error {
  constructor(readonly kind: FinanceKind) {
    super(`This ${kind} is archived. Restore it before changing it.`);
    this.name = "FinanceArchivedError";
  }
}

export class DuplicateFeeHeadError extends Error {
  constructor() {
    super("A fee head with this name already exists. Choose another name.");
    this.name = "DuplicateFeeHeadError";
  }
}

export class DuplicateFeeStructureError extends Error {
  constructor() {
    super(
      "There is already an active structure for this fee head with the same branch, program, year and class or course. Change or archive that one instead.",
    );
    this.name = "DuplicateFeeStructureError";
  }
}

/** The branch-program pair is missing, archived or outside the person's branches. */
export class FeePairUnavailableError extends Error {
  constructor() {
    super(
      "That branch and program was not found, is archived, or is outside your branches.",
    );
    this.name = "FeePairUnavailableError";
  }
}

/** The year, class or course is missing, archived, in another program, or the wrong kind for the program. */
export class FeeTargetMismatchError extends Error {
  constructor(
    readonly field: "academicYearId" | "classId" | "courseId" | "feeHeadId",
  ) {
    super(
      field === "academicYearId"
        ? "That academic year was not found or is archived."
        : field === "classId"
          ? "That class is not in this branch and program (classes are for school programs), or it is archived."
          : field === "courseId"
            ? "That course is not in this branch and program (courses are for coaching programs), or it is archived."
            : "That fee head was not found or is archived.",
    );
    this.name = "FeeTargetMismatchError";
  }
}

/** Invoices are generated only for an active enrollment (Phase 16A). */
export class FeeAccountInactiveError extends Error {
  constructor() {
    super(
      "This enrollment is not active, so no new invoice can be generated for it.",
    );
    this.name = "FeeAccountInactiveError";
  }
}

/** The month is malformed, before the enrollment began, or too far ahead. */
export class FeePeriodInvalidError extends Error {
  constructor(
    readonly reason: "format" | "before_enrollment" | "too_far_ahead",
  ) {
    super(
      reason === "before_enrollment"
        ? "That month is before this enrollment began."
        : reason === "too_far_ahead"
          ? "Invoices can be generated at most 12 months ahead."
          : "Choose a month as YYYY-MM.",
    );
    this.name = "FeePeriodInvalidError";
  }
}

/** Two equally specific structures for one fee head apply. The app never guesses which amount is right. */
export class FeeStructureConflictError extends Error {
  constructor(readonly feeHeadName: string) {
    super(
      `More than one fee structure for “${feeHeadName}” applies to this student in that month. Narrow or archive one of them, then try again.`,
    );
    this.name = "FeeStructureConflictError";
  }
}

/** The same form (idempotency key) was submitted again with different details (Phase 17A.1). */
export class IdempotencyKeyReusedError extends Error {
  constructor() {
    super(
      "This form was already submitted with different details. Reload the page and enter the payment again.",
    );
    this.name = "IdempotencyKeyReusedError";
  }
}

/** The day the money was received is in the future or too long ago. */
export class PaymentDateInvalidError extends Error {
  constructor(readonly reason: "future" | "too_old") {
    super(
      reason === "future"
        ? "The day received cannot be in the future."
        : "The day received can be at most one year ago.",
    );
    this.name = "PaymentDateInvalidError";
  }
}

/** More than what is left of the payment to allocate (Phase 17A.2). */
export class AllocationExceedsPaymentError extends Error {
  constructor() {
    super(
      "That is more than what is left of this payment to allocate. Lower the amounts.",
    );
    this.name = "AllocationExceedsPaymentError";
  }
}

/** More than what is still owed on the invoice. */
export class AllocationExceedsInvoiceError extends Error {
  constructor(readonly invoiceNumber: string) {
    super(
      `That is more than what is still owed on invoice ${invoiceNumber}. Lower the amount.`,
    );
    this.name = "AllocationExceedsInvoiceError";
  }
}

/** The invoice is cancelled, so nothing can be allocated to it. */
export class InvoiceCancelledError extends Error {
  constructor(readonly invoiceNumber: string) {
    super(
      `Invoice ${invoiceNumber} is cancelled, so payments cannot be allocated to it.`,
    );
    this.name = "InvoiceCancelledError";
  }
}

/** Live payment allocations cover the invoice, so it cannot be cancelled until they are reversed. */
export class InvoiceHasAllocationsError extends Error {
  constructor() {
    super(
      "Payments are allocated to this invoice. Reverse those allocations first, then cancel the invoice.",
    );
    this.name = "InvoiceHasAllocationsError";
  }
}

/** The payment was reversed (Phase 17B.1), so it cannot be allocated. */
export class PaymentReversedError extends Error {
  constructor() {
    super("This payment was reversed, so it cannot be allocated.");
    this.name = "PaymentReversedError";
  }
}

/** Phase 42: an invoice with live adjustments is not cancelled until they are reversed. */
export class InvoiceHasAdjustmentsError extends Error {
  constructor() {
    super(
      "This invoice has write-offs or corrections. Reverse them before cancelling it.",
    );
    this.name = "InvoiceHasAdjustmentsError";
  }
}

/** Phase 42: a payment with refunds requested or approved is not reversed. */
export class PaymentHasRefundsError extends Error {
  constructor() {
    super(
      "This payment has refunds. Reject or cancel them before reversing the payment.",
    );
    this.name = "PaymentHasRefundsError";
  }
}

/** The PostgreSQL constraint (or trigger-raised constraint name) behind an error, if any. */
export function constraintOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (typeof current !== "object" || current === null) return undefined;
    const candidate = current as { constraint?: unknown; cause?: unknown };
    if (typeof candidate.constraint === "string") return candidate.constraint;
    current = candidate.cause;
  }
  return undefined;
}
