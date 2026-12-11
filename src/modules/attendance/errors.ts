/** Errors the attendance services throw (Phase 20, ADR-0027). Messages are written for the person using the screen. */

/** Missing, archived, another institute's, or not a group this person teaches. One answer for all of them. */
export class AttendanceGroupUnavailableError extends Error {
  constructor() {
    super(
      "That class or batch was not found, or you are not assigned to teach it on that date.",
    );
    this.name = "AttendanceGroupUnavailableError";
  }
}

/** Missing, another institute's, outside the person's branches, or not theirs to see. */
export class AttendanceSessionNotFoundError extends Error {
  constructor() {
    super("That attendance session was not found.");
    this.name = "AttendanceSessionNotFoundError";
  }
}

export class AttendanceSessionSubmittedError extends Error {
  constructor() {
    super(
      "This attendance has already been submitted. A mark can now change only through a correction.",
    );
    this.name = "AttendanceSessionSubmittedError";
  }
}

export class AttendanceSessionNotSubmittedError extends Error {
  constructor() {
    super(
      "This attendance is still a draft. Corrections are only for submitted attendance.",
    );
    this.name = "AttendanceSessionNotSubmittedError";
  }
}

export class AttendanceFutureDateError extends Error {
  constructor() {
    super("Attendance cannot be marked for a future date.");
    this.name = "AttendanceFutureDateError";
  }
}

/** A mark for an enrollment that is not in the class or batch. */
export class AttendanceNotOnRosterError extends Error {
  constructor() {
    super(
      "One of the students is not in this class or batch. Reload the page and try again.",
    );
    this.name = "AttendanceNotOnRosterError";
  }
}

export class AttendanceIncompleteError extends Error {
  readonly unmarked: number;
  constructor(unmarked: number) {
    super(
      unmarked === 0
        ? "There are no students to mark in this class or batch."
        : `Mark every student before submitting (${unmarked} not marked yet).`,
    );
    this.name = "AttendanceIncompleteError";
    this.unmarked = unmarked;
  }
}

/** Missing, another institute's, or outside the person's branches. */
export class AttendanceRecordNotFoundError extends Error {
  constructor() {
    super("That attendance mark was not found.");
    this.name = "AttendanceRecordNotFoundError";
  }
}

export class AttendanceNoChangeError extends Error {
  constructor() {
    super("The new mark is the same as the current one. Nothing to correct.");
    this.name = "AttendanceNoChangeError";
  }
}
