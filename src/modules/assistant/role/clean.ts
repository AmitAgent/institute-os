/**
 * What a tool may pass to the model (Phase 91, ADR-0100). Tools NAME the fields they pass (`pick`, `list`); this last
 * filter is the second lock: ids and email addresses never pass, and phone numbers and postal addresses only for a
 * screen that shows them to this person.
 */
export const LIST_LIMIT = 40;
const TEXT_LIMIT = 600;

/** Only the named fields of one record. */
export function pick<T extends object, K extends keyof T>(
  record: T,
  ...keys: K[]
): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) out[key] = record[key];
  return out;
}

export type Listed<R> = { total: number; shown: number; rows: R[] };

/** Only the named fields of the first rows, and how many there are. */
export function list<T extends object, K extends keyof T>(
  records: readonly T[],
  ...keys: K[]
): Listed<Pick<T, K>> {
  const rows = records.slice(0, LIST_LIMIT).map((r) => pick(r, ...keys));
  return { total: records.length, shown: rows.length, rows };
}

const UUID =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const EMAIL = /[^\s@<>"',;()]+@[^\s@<>"',;()]+\.[^\s@<>"',;()]+/g;
/** Ten or more digits, however they are spaced: a phone number (dates such as 2026-12-25 have eight). */
const PHONE = /\+?\d(?:[\s().-]{0,2}\d){9,14}/g;

const ID_KEY = /(^id$|Ids?$|^key$|Key$)/;
const EMAIL_KEY = /email/i;
const CONTACT_KEY =
  /(phone|mobile|whatsappNumber|tel$|address|postal|pincode|destination)/i;

function cleanText(text: string, contacts: boolean): string {
  const safe = text.replace(UUID, "").replace(EMAIL, "[hidden]");
  return (contacts ? safe : safe.replace(PHONE, "[hidden]")).slice(
    0,
    TEXT_LIMIT,
  );
}

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Data as the model sees it. Money in paise becomes rupees; dates become text; empty values are left out. */
export function cleanForModel(value: unknown, contacts = false): unknown {
  if (value === null || value === undefined || value === "") return undefined;
  if (value instanceof Date) return value.toISOString().slice(0, 16);
  if (typeof value === "string") return cleanText(value, contacts);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value))
    return value
      .slice(0, LIST_LIMIT)
      .map((v) => cleanForModel(v, contacts))
      .filter((v) => v !== undefined);
  if (value instanceof Map)
    return cleanForModel(Object.fromEntries(value), contacts);
  if (typeof value !== "object") return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (ID_KEY.test(key) || EMAIL_KEY.test(key)) continue;
    if (!contacts && CONTACT_KEY.test(key)) continue;
    if (key.endsWith("Paise") && typeof v === "number") {
      out[key.slice(0, -5)] = rupees(v);
      continue;
    }
    const cleaned = cleanForModel(v, contacts);
    if (cleaned !== undefined) out[cleanText(key, contacts)] = cleaned;
  }
  return out;
}
