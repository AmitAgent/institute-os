/** Errors the examination services throw (Phase 22, ADR-0029). Messages are written for the person using the screen. */

/** Missing, another institute's, outside the person's branches, or not theirs to see. One answer for all of them. */
export class ExaminationNotFoundError extends Error {
  constructor() {
    super("That examination was not found.");
    this.name = "ExaminationNotFoundError";
  }
}

export class GradeScaleUnavailableError extends Error {
  constructor() {
    super("That grade scale was not found or is archived.");
    this.name = "GradeScaleUnavailableError";
  }
}

export class ExamTargetUnavailableError extends Error {
  constructor() {
    super(
      "That class, academic year, batch or subject was not found, is archived, or is outside your branches.",
    );
    this.name = "ExamTargetUnavailableError";
  }
}

/** Marks exist, so the paper's marks, the scale or the paper itself can no longer change. */
export class ExaminationHasMarksError extends Error {
  constructor() {
    super(
      "Marks have already been entered, so this can no longer change. Corrections go through the marks.",
    );
    this.name = "ExaminationHasMarksError";
  }
}

/** Parents have seen marks of this class test, so it cannot become a term or final examination (ADR-0089). */
export class ExaminationTypeFixedError extends Error {
  constructor() {
    super(
      "Marks of this class test were shared with parents, so it must stay a class test.",
    );
    this.name = "ExaminationTypeFixedError";
  }
}

export class ExaminationArchivedError extends Error {
  constructor() {
    super("This examination is archived.");
    this.name = "ExaminationArchivedError";
  }
}

/** Missing, another institute's, outside the person's branches, or not a paper this person may mark. */
export class MarkSheetUnavailableError extends Error {
  constructor() {
    super(
      "That paper was not found, or you are not assigned to teach that subject to that class or batch.",
    );
    this.name = "MarkSheetUnavailableError";
  }
}

/** The sheet is not in the state the action needs. */
export class MarkSheetStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarkSheetStateError";
  }
}

export class MarksIncompleteError extends Error {
  constructor(public readonly missing: number) {
    super(
      `Enter marks (or absent) for every student before submitting. ${missing} still missing.`,
    );
    this.name = "MarksIncompleteError";
  }
}

export class MarksOverMaximumError extends Error {
  constructor(max: string) {
    super(`Marks cannot be more than the maximum of ${max}.`);
    this.name = "MarksOverMaximumError";
  }
}

/** The person entered or submitted these marks, so they cannot approve or publish them. */
export class SelfApprovalError extends Error {
  constructor() {
    super(
      "You entered or submitted these marks, so someone else must approve and publish them.",
    );
    this.name = "SelfApprovalError";
  }
}

export class PaperExistsError extends Error {
  constructor() {
    super("This examination already has a paper for that subject.");
    this.name = "PaperExistsError";
  }
}
