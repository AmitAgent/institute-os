/** Errors the notice services throw (Phase 21, ADR-0028). Messages are written for the person using the screen. */

/** Missing, another institute's, or outside the person's branches. One answer for all of them. */
export class NoticeNotFoundError extends Error {
  constructor() {
    super("That notice was not found.");
    this.name = "NoticeNotFoundError";
  }
}

export class NoticeNotDraftError extends Error {
  constructor() {
    super(
      "This notice has been published, so it can no longer be edited. Expire it and write a new one instead.",
    );
    this.name = "NoticeNotDraftError";
  }
}

export class NoticeNotPublishedError extends Error {
  constructor() {
    super("Only a published notice can be expired.");
    this.name = "NoticeNotPublishedError";
  }
}

export class NoticeNeedsAudienceError extends Error {
  constructor() {
    super("Choose at least one audience before publishing.");
    this.name = "NoticeNeedsAudienceError";
  }
}

/**
 * A chosen audience is missing, from another institute, or outside the person's branches. The whole institute, a
 * program across branches and named guardians need access to every branch.
 */
export class NoticeAudienceUnavailableError extends Error {
  constructor() {
    super(
      "One of the chosen audiences is not available to you. Branch-limited staff can send only to their own branches, classes, sections and batches.",
    );
    this.name = "NoticeAudienceUnavailableError";
  }
}

export class NoticeExpiryError extends Error {
  constructor() {
    super("The end must be after the notice starts showing.");
    this.name = "NoticeExpiryError";
  }
}
