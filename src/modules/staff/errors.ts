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

/** The staff record cannot take new assignments: missing, archived, marked as left, or not in this institute. */
export class StaffUnavailableError extends Error {
  constructor() {
    super(
      "That staff member was not found, is archived, or has left. Only current staff can be assigned.",
    );
    this.name = "StaffUnavailableError";
  }
}

/** The branch-program pair, section, batch or subject is missing, archived, outside the person's branches, or does not fit. */
export class TeachingGroupUnavailableError extends Error {
  constructor() {
    super(
      "That class section or batch was not found, is archived, or is outside your branches.",
    );
    this.name = "TeachingGroupUnavailableError";
  }
}

export class TeachingSubjectMismatchError extends Error {
  constructor() {
    super(
      "That subject is not taught in this section's program or this batch's course, or it is archived. Choose a subject from the list.",
    );
    this.name = "TeachingSubjectMismatchError";
  }
}

/** A teacher must first be placed at the branch and program (a staff assignment) that covers the start date. */
export class NoStaffAssignmentError extends Error {
  constructor() {
    super(
      "This staff member does not work at that branch and program on the start date. Add them to the branch and program first.",
    );
    this.name = "NoStaffAssignmentError";
  }
}

export class AssignmentOverlapError extends Error {
  constructor() {
    super(
      "This staff member already has the same assignment for some of those dates. End the earlier one first or choose other dates.",
    );
    this.name = "AssignmentOverlapError";
  }
}

export class ClassTeacherTakenError extends Error {
  constructor() {
    super(
      "This section already has a class teacher for some of those dates. End that assignment first.",
    );
    this.name = "ClassTeacherTakenError";
  }
}

export class StaffAssignmentNotFoundError extends Error {
  constructor() {
    super("That assignment was not found in this institute.");
    this.name = "StaffAssignmentNotFoundError";
  }
}

export class AssignmentAlreadyEndedError extends Error {
  constructor() {
    super("This assignment has already been ended.");
    this.name = "AssignmentAlreadyEndedError";
  }
}

/** The end date is before the start, or later than the last day already planned. */
export class InvalidEndDateError extends Error {
  constructor() {
    super(
      "The last day must be on or after the start date, and not later than the last day already planned.",
    );
    this.name = "InvalidEndDateError";
  }
}
