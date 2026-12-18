/**
 * Values the assistant puts in a form's link (Phase 52, ADR-0060): read from the page's query, trimmed, cut to the
 * field's length and dropped if they do not match the field's shape. They only fill fields in; the form still checks
 * everything and nothing is saved until the person confirms.
 */
export type SearchParams = Promise<
  Record<string, string | string[] | undefined>
>;

export function prefillText(
  query: Record<string, string | string[] | undefined>,
  key: string,
  max: number,
): string {
  const raw = query[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .trim()
    .slice(0, max);
}

export function prefillDate(
  query: Record<string, string | string[] | undefined>,
  key: string,
): string {
  const value = prefillText(query, key, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

/** `YYYY-MM-DDTHH:MM`, the shape of a datetime-local input. */
export function prefillDateTime(
  query: Record<string, string | string[] | undefined>,
  key: string,
): string {
  const value = prefillText(query, key, 16);
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? value : "";
}

export function prefillAmount(
  query: Record<string, string | string[] | undefined>,
  key: string,
): string {
  const value = prefillText(query, key, 12);
  return /^\d{1,9}(\.\d{1,2})?$/.test(value) ? value : "";
}
