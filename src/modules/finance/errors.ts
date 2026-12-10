/** Errors the finance services throw. Messages are written for the person using the screen and never carry amounts. */
export type FinanceKind = "fee head" | "fee structure" | "fee account";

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
