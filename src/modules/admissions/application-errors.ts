/** Errors the application workflow throws (Phase 11, ADR-0010). Messages are written for the person using the screen. */
export class ApplicationNotFoundError extends Error {
  constructor() {
    super("That application was not found.");
    this.name = "ApplicationNotFoundError";
  }
}

export class ApplicationAlreadyExistsError extends Error {
  readonly applicationId: string;
  constructor(applicationId: string) {
    super("An application has already been started from this enquiry.");
    this.name = "ApplicationAlreadyExistsError";
    this.applicationId = applicationId;
  }
}

export class EnquiryNotConvertibleError extends Error {
  constructor() {
    super("An enquiry marked as spam cannot be turned into an application.");
    this.name = "EnquiryNotConvertibleError";
  }
}

/** The application is in a status where this step is not allowed. */
export class InvalidApplicationStepError extends Error {
  constructor(message = "That step is not available for this application.") {
    super(message);
    this.name = "InvalidApplicationStepError";
  }
}

/** Something that must be done first has not been done (a branch and program, or the duplicate review). */
export class ApplicationIncompleteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApplicationIncompleteError";
  }
}

/** The branch or branch-program is unknown, archived, not offered, or outside this person's branches. */
export class BranchProgramUnavailableError extends Error {
  constructor(
    message = "That branch and program is not available. Choose one from the list.",
  ) {
    super(message);
    this.name = "BranchProgramUnavailableError";
  }
}
