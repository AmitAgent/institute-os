/** Something asked of the learning history that cannot be done; the message is safe to show. */
export class ContinuityError extends Error {
  constructor(
    message: string,
    readonly code:
      "not_found" | "input" | "already_decided" | "feature_off" = "input",
  ) {
    super(message);
    this.name = "ContinuityError";
  }
}
