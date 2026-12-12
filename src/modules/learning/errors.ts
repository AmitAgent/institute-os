/** Errors the homework and resource services throw (Phase 23, ADR-0030). Messages are for the person on the screen. */

/** Missing, another institute's, outside the person's branches or classes. One answer for all of them. */
export class LearningItemNotFoundError extends Error {
  constructor() {
    super("That homework or resource was not found.");
    this.name = "LearningItemNotFoundError";
  }
}

export class LearningGroupUnavailableError extends Error {
  constructor() {
    super(
      "Choose only classes or batches you teach (or, for reviewers, in your branches), all from the same branch and program.",
    );
    this.name = "LearningGroupUnavailableError";
  }
}

export class LearningSubjectUnavailableError extends Error {
  constructor() {
    super(
      "That subject is not taught in this branch and program, or is archived.",
    );
    this.name = "LearningSubjectUnavailableError";
  }
}

export class LearningItemStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LearningItemStateError";
  }
}
