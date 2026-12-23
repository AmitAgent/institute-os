/** Something asked of the growth profile that cannot be done; the message is safe to show. */
export class GrowthError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "input" | "state" = "input",
  ) {
    super(message);
    this.name = "GrowthError";
  }
}
