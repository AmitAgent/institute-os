/** Errors the staff side of admissions throws. Messages are written for the person using the screen. */
export class EnquiryNotFoundError extends Error {
  constructor() {
    super("That enquiry was not found.");
    this.name = "EnquiryNotFoundError";
  }
}
