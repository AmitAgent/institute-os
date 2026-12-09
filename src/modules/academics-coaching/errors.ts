/** Errors the coaching structure services throw. Messages are written for the person using the screen. */
export type CoachingKind = "course" | "batch" | "subject";

export class NotCoachingProgramError extends Error {
  constructor() {
    super(
      "Courses and batches can only be added to a coaching-style program. This program uses another model.",
    );
    this.name = "NotCoachingProgramError";
  }
}

/** The course is missing, archived, or outside the person's branches. One answer for all of them. */
export class CourseUnavailableError extends Error {
  constructor() {
    super(
      "That course was not found, is archived, or is outside your branches.",
    );
    this.name = "CourseUnavailableError";
  }
}

export class CoachingNotFoundError extends Error {
  constructor(readonly kind: CoachingKind) {
    super(`That ${kind} was not found in this institute.`);
    this.name = "CoachingNotFoundError";
  }
}

export class CoachingArchivedError extends Error {
  constructor(readonly kind: CoachingKind) {
    super(`This ${kind} is archived. Restore it before changing it.`);
    this.name = "CoachingArchivedError";
  }
}

export class CourseArchivedParentError extends Error {
  constructor() {
    super("The course is archived. Restore the course first.");
    this.name = "CourseArchivedParentError";
  }
}

export class DuplicateCoachingNameError extends Error {
  constructor(readonly kind: "course" | "batch") {
    super(
      kind === "course"
        ? "A course with this name already exists in this program. Choose another name."
        : "A batch with this name already exists in this course. Choose another name.",
    );
    this.name = "DuplicateCoachingNameError";
  }
}

/** The subject is missing, archived, or belongs to a different branch and program than the course. */
export class SubjectMismatchError extends Error {
  constructor() {
    super(
      "That subject is not in the same branch and program as this course, or it is archived. Choose a subject from the list.",
    );
    this.name = "SubjectMismatchError";
  }
}

export class SubjectAlreadyLinkedError extends Error {
  constructor() {
    super("This subject is already linked to the course.");
    this.name = "SubjectAlreadyLinkedError";
  }
}

/** The enrollment is missing, belongs to another institute, or is outside the person's branches. */
export class AssignmentEnrollmentNotFoundError extends Error {
  constructor() {
    super("That enrollment was not found in this institute.");
    this.name = "AssignmentEnrollmentNotFoundError";
  }
}

export class AssignmentEnrollmentNotActiveError extends Error {
  constructor() {
    super(
      "Only active enrollments can be assigned to a batch. This enrollment is withdrawn or completed.",
    );
    this.name = "AssignmentEnrollmentNotActiveError";
  }
}

/** The enrollment is not in the same branch and program as the batch's course (for example a school enrollment). */
export class AssignmentMismatchError extends Error {
  constructor() {
    super(
      "This enrollment is not in the same branch and program as the batch's course, so it cannot join this batch.",
    );
    this.name = "AssignmentMismatchError";
  }
}

/** There is no current assignment of this enrollment to that batch. */
export class AssignmentNotFoundError extends Error {
  constructor() {
    super("This enrollment is not currently assigned to that batch.");
    this.name = "AssignmentNotFoundError";
  }
}

export class AlreadyAssignedError extends Error {
  constructor() {
    super("This enrollment is already in the batch you chose.");
    this.name = "AlreadyAssignedError";
  }
}
