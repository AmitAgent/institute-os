/** Errors the student and guardian services throw. Messages are written for the person using the screen. */
export class StudentNotFoundError extends Error {
  constructor() {
    super("That student was not found.");
    this.name = "StudentNotFoundError";
  }
}

export class GuardianNotFoundError extends Error {
  constructor() {
    super("That guardian was not found.");
    this.name = "GuardianNotFoundError";
  }
}

export class LinkNotFoundError extends Error {
  constructor() {
    super("That link between a student and a guardian was not found.");
    this.name = "LinkNotFoundError";
  }
}

export class DuplicateLinkError extends Error {
  constructor() {
    super(
      "This guardian is already linked to this student. Open the existing link to change it.",
    );
    this.name = "DuplicateLinkError";
  }
}

export class EnrollmentNotFoundError extends Error {
  constructor() {
    super("That enrollment was not found.");
    this.name = "EnrollmentNotFoundError";
  }
}

export class InvalidEnrollmentChangeError extends Error {
  constructor() {
    super(
      "That change is not allowed for an enrollment in its current status.",
    );
    this.name = "InvalidEnrollmentChangeError";
  }
}
