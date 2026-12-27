type Values = Record<string, string | number>;

/** Chooses the word for a number: `{count|lesson|lessons}` becomes "lesson" when `count` is 1, else "lessons". */
export function pluralise(text: string, values: Values): string {
  return text.replace(
    /\{(\w+)\|([^|{}]*)\|([^|{}]*)\}/g,
    (_, key: string, one: string, other: string) =>
      Number(values[key]) === 1 ? one : other,
  );
}

/** Puts values into a message: `{name}` is replaced by the value, `{count|lesson|lessons}` by the right word. */
export function fill(text: string, values: Values): string {
  return pluralise(text, values).replace(/\{(\w+)\}/g, (_, key: string) =>
    String(values[key] ?? ""),
  );
}

/** Classes before the first numbered one, in the order children go through them. */
const BEFORE_FIRST = [
  /^(play ?group|play ?way|play ?school)\b/i,
  /^pre[- ]?(nursery|kg)\b/i,
  /^nursery\b/i,
  /^(lkg|jr\.? ?kg|junior kg|kg ?1|kg ?i)\b/i,
  /^(ukg|sr\.? ?kg|senior kg|kg ?2|kg ?ii)\b/i,
  /^(kg|prep)\b/i,
];
const ROMAN = [
  "i",
  "ii",
  "iii",
  "iv",
  "v",
  "vi",
  "vii",
  "viii",
  "ix",
  "x",
  "xi",
  "xii",
];
const collator = new Intl.Collator("en", { numeric: true });

const early = (name: string) => BEFORE_FIRST.findIndex((r) => r.test(name));
/** Roman numerals after the word as digits, only to compare. */
const arabic = (name: string) =>
  name.replace(
    /^((?:class|grade|std\.?|standard)\s+)([ivx]+)\b/i,
    (all, word: string, numeral: string) => {
      const n = ROMAN.indexOf(numeral.toLowerCase());
      return n < 0 ? all : `${word}${n + 1}`;
    },
  );

/**
 * The order of class and batch names in a list: nursery and kindergarten first, then by number (2 before 10, also
 * for roman numerals), then by name. For lists that hold only the name; a query on classes orders by `sort_order`.
 */
export function compareClassNames(a: string, b: string): number {
  const x = early(a.trim());
  const y = early(b.trim());
  if (x !== y) {
    if (x < 0) return 1;
    if (y < 0) return -1;
    return x - y;
  }
  return collator.compare(arabic(a.trim()), arabic(b.trim()));
}
