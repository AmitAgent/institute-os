/** Errors the staff services throw. Messages are written for the person using the screen. */

/** Missing, another institute's, outside the person's branches, or not theirs to see. One answer for all of them. */
export class StaffNotFoundError extends Error {
  constructor() {
    super("That staff record was not found in this institute.");
    this.name = "StaffNotFoundError";
  }
}

export class StaffArchivedError extends Error {
  constructor() {
    super("This staff record is archived. Restore it before changing it.");
    this.name = "StaffArchivedError";
  }
}

/** The home branch is missing, archived or outside the person's branches. */
export class StaffBranchUnavailableError extends Error {
  constructor() {
    super(
      "That branch was not found, is archived, or is outside your branches. Choose a branch from the list.",
    );
    this.name = "StaffBranchUnavailableError";
  }
}

/** The membership is missing, revoked, or belongs to another institute. */
export class MembershipUnavailableError extends Error {
  constructor() {
    super(
      "That account does not have active access to this institute. Choose an account from the list.",
    );
    this.name = "MembershipUnavailableError";
  }
}

export class MembershipAlreadyLinkedError extends Error {
  constructor() {
    super(
      "That account is already linked to another staff record. One account can belong to only one staff record.",
    );
    this.name = "MembershipAlreadyLinkedError";
  }
}

export class StaffAlreadyLinkedError extends Error {
  constructor() {
    super(
      "This staff record is already linked to an account. Remove that link first.",
    );
    this.name = "StaffAlreadyLinkedError";
  }
}
