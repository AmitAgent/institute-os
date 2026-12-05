/**
 * A log-safe summary of an error from the enquiry path. The database layer's errors carry the SQL parameters,
 * which here are a family's names, phone number and message, so the error object itself must never be logged
 * (ADR-0008). Only the error's kind and its PostgreSQL code are kept.
 */
export function safeErrorSummary(error: unknown): {
  name: string;
  code: string | null;
} {
  const codeOf = (value: unknown): string | null =>
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof (value as { code: unknown }).code === "string"
      ? (value as { code: string }).code
      : null;
  const cause =
    typeof error === "object" && error !== null && "cause" in error
      ? (error as { cause: unknown }).cause
      : null;
  return {
    name: error instanceof Error ? error.name : "UnknownError",
    code: codeOf(error) ?? codeOf(cause),
  };
}
