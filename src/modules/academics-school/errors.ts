/** Errors the school academic structure services throw. Messages are written for the person using the screen. */
export type StructureKind = "academic year" | "class" | "section" | "subject";

export class AcademicsNotFoundError extends Error {
  constructor(readonly kind: StructureKind) {
    super(`That ${kind} was not found in this institute.`);
    this.name = "AcademicsNotFoundError";
  }
}

export class AcademicsArchivedError extends Error {
  constructor(readonly kind: StructureKind) {
    super(`This ${kind} is archived. Restore it before changing it.`);
    this.name = "AcademicsArchivedError";
  }
}

/** A parent the new or restored row depends on is archived, for example a section whose class is archived. */
export class ParentArchivedError extends Error {
  constructor(readonly parent: StructureKind) {
    super(`The ${parent} is archived. Restore it first.`);
    this.name = "ParentArchivedError";
  }
}

const DUPLICATE_MESSAGES: Record<StructureKind, string> = {
  "academic year":
    "An academic year with this name already exists. Choose another name.",
  class:
    "A class with this name already exists in this program. Choose another name.",
  section:
    "A section with this name already exists in this class and year. Choose another name.",
  subject:
    "A subject with this name already exists in this program. Choose another name.",
};

export class DuplicateNameError extends Error {
  constructor(readonly kind: StructureKind) {
    super(DUPLICATE_MESSAGES[kind]);
    this.name = "DuplicateNameError";
  }
}

export class AcademicYearOverlapError extends Error {
  constructor(readonly otherYearName: string) {
    super(
      `These dates overlap the academic year "${otherYearName}". Change the dates, or archive that year first.`,
    );
    this.name = "AcademicYearOverlapError";
  }
}

/**
 * The branch and program pair is missing, archived, belongs to an archived branch or program, or is outside the
 * person's branches. One answer for all of them, so a person cannot probe for pairs they may not see.
 */
export class PairUnavailableError extends Error {
  constructor() {
    super(
      "That program is not offered at that branch, or it is archived, or it is outside your branches.",
    );
    this.name = "PairUnavailableError";
  }
}

export class NotSchoolProgramError extends Error {
  constructor() {
    super(
      "Classes and sections can only be added to a school-style program. This program uses another model.",
    );
    this.name = "NotSchoolProgramError";
  }
}

/** The enrollment is withdrawn or completed: only an active enrollment is placed in a class and section. */
export class EnrollmentNotActiveError extends Error {
  constructor() {
    super(
      "Only an active enrollment can be placed in a class and section. Reopen the enrollment first.",
    );
    this.name = "EnrollmentNotActiveError";
  }
}

/** The section belongs to another branch or program than the enrollment. */
export class PlacementMismatchError extends Error {
  constructor() {
    super(
      "This section is not at the branch and program this student is enrolled in. Choose a section from the list.",
    );
    this.name = "PlacementMismatchError";
  }
}

/** "Copy sections" was asked to copy a year onto itself. */
export class SameYearError extends Error {
  constructor() {
    super(
      "Choose two different academic years: one to copy from, one to copy to.",
    );
    this.name = "SameYearError";
  }
}

/** The chosen section is not in the next class, or not in a later year, or is of another branch or program. */
export class PromotionTargetError extends Error {
  constructor() {
    super(
      "Students can only be promoted to a section of the next class, in a later year, at the same branch and program. Choose a section from the list.",
    );
    this.name = "PromotionTargetError";
  }
}
