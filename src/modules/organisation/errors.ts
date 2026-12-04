/** Errors the organisation services throw. Messages are written for the person using the screen. */
export class OrganisationNotFoundError extends Error {
  constructor(readonly kind: "branch" | "program") {
    super(`That ${kind} was not found in this institute.`);
    this.name = "OrganisationNotFoundError";
  }
}

export class OrganisationArchivedError extends Error {
  constructor(readonly kind: "branch" | "program") {
    super(`This ${kind} is archived. Restore it before changing it.`);
    this.name = "OrganisationArchivedError";
  }
}

export class DuplicateCodeError extends Error {
  constructor(readonly kind: "branch" | "program") {
    super(
      `A ${kind} with this code already exists in this institute. Choose another code.`,
    );
    this.name = "DuplicateCodeError";
  }
}
