/**
 * What may never leave the institute in shared material (Phase 66, ADR-0071). Pure, so it is unit tested.
 *
 * Refused: an email address; a phone-like number (10 or more digits, allowing spaces, dashes, dots or a +91); any
 * full name of the institute's students, guardians, staff or users (two words or more, whole words, any case); an
 * admission number of four characters or more. Single-word names are not matched (too many ordinary words), which
 * the ADR records as a known limit: the teacher still confirms that the material holds no personal data.
 */
export type PersonalDataFinding =
  "email" | "phone" | "name" | "admission_number";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
/** Ten or more digits, with single separators between them (phone, Aadhaar-like or account numbers). */
const LONG_NUMBER = /(?:\+?\d[\s.-]?){10,}/;

const fold = (s: string) =>
  ` ${s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

export function findPersonalData(
  text: string,
  known: { names: string[]; admissionNumbers: string[] },
): PersonalDataFinding[] {
  const found = new Set<PersonalDataFinding>();
  if (EMAIL.test(text)) found.add("email");
  if (LONG_NUMBER.test(text)) found.add("phone");
  const haystack = fold(text);
  for (const name of known.names) {
    const n = fold(name);
    if (n.trim().split(" ").length >= 2 && haystack.includes(n)) {
      found.add("name");
      break;
    }
  }
  for (const number of known.admissionNumbers) {
    const n = fold(number);
    if (n.trim().length >= 4 && haystack.includes(n)) {
      found.add("admission_number");
      break;
    }
  }
  return [...found];
}
