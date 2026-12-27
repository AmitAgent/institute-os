import { MAX_AMOUNT_PAISE } from "@/lib/db/schema/finance";

/**
 * Money (Phase 15A.1, ADR-0017). An amount is a whole number of PAISE. Nothing here uses floating-point arithmetic:
 * rupee text is split into its rupee and paise digits and joined as integers, and formatting does the reverse with
 * integer division and string padding.
 */
export type Paise = number;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

/** True for a whole, positive number of paise within the per-amount limit. */
export function isValidAmount(value: unknown): value is Paise {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_AMOUNT_PAISE
  );
}

const RUPEES = /^(\d{1,9})(?:\.(\d{1,2}))?$/;
const GROUPED = /^\d{1,3}(?:,\d{2})*(?:,\d{3})$|^\d{1,3}(?:,\d{3})+$/;

/**
 * Parses what a person types as rupees into paise: "1250", "1,250.5", "₹ 1,25,000.00", "Rs. 99.99". Commas may follow
 * Indian (1,25,000) or international (125,000) grouping, but must be in the right places. Refuses negatives, more than
 * two decimals, letters, zero and anything over the limit. Never goes through a float.
 */
export function parseRupees(input: string): Paise {
  const text = input
    .trim()
    .replace(/^(₹|rs\.?|inr)\s*/i, "")
    .trim();
  const [whole = "", ...rest] = text.split(".");
  if (rest.length > 1)
    throw new MoneyError("Enter an amount such as 1250 or 1,250.50.");
  if (whole.includes(",") && !GROUPED.test(whole)) {
    throw new MoneyError("Check the commas in the amount.");
  }
  const plain = whole.replace(/,/g, "") + (rest.length ? `.${rest[0]}` : "");
  const match = RUPEES.exec(plain);
  if (!match) {
    throw new MoneyError(
      "Enter an amount in rupees, with at most two digits after the point.",
    );
  }
  const rupees = Number(match[1]);
  const paise = Number((match[2] ?? "").padEnd(2, "0"));
  const total = rupees * 100 + paise;
  if (!isValidAmount(total)) {
    throw new MoneyError(
      total <= 0
        ? "The amount must be more than zero."
        : "That amount is too large. Check the number of digits.",
    );
  }
  return total;
}

/** Indian digit grouping of a whole number given as a string of digits: 12500000 → "1,25,00,000". */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${head},${last3}`;
}

/**
 * For people: 125050 → "₹1,250.50", and whole rupees without paise, 125000 → "₹1,250". Without the symbol it is a plain
 * number for a field or a file, always with two decimals. Negative amounts get a leading minus sign.
 */
export function formatPaise(
  value: Paise,
  options: { symbol?: boolean } = {},
): string {
  if (!Number.isSafeInteger(value))
    throw new MoneyError("Not a whole number of paise.");
  const negative = value < 0;
  const abs = Math.abs(value);
  // Exact for every safe integer: abs % 100 is exact, and dividing a multiple of 100 by 100 is exact.
  const paise = abs % 100;
  const rupees = (abs - paise) / 100;
  const decimals =
    paise === 0 && options.symbol !== false
      ? ""
      : `.${String(paise).padStart(2, "0")}`;
  const text = `${groupIndian(String(rupees))}${decimals}`;
  return `${negative ? "-" : ""}${options.symbol === false ? "" : "₹"}${text}`;
}

/**
 * For paper people keep: receipts, and any bill or fee section that is printed or downloaded. Always two decimals,
 * 125000 → "₹1,250.00". Screens, messages and the assistant use `formatPaise`.
 */
export function formatPaiseOnPaper(value: Paise): string {
  const sign = value < 0 ? "-" : "";
  return `${sign}₹${formatPaise(Math.abs(value), { symbol: false })}`;
}

const LAKH = 10_000_000;
const CRORE = 1_000_000_000;

/**
 * For a large number on a tile: 130671000 → "₹13.07 L", 1200000000 → "₹1.2 Cr". Rounded to two decimals, so the exact
 * amount belongs beside it. Below one lakh it is exact.
 */
export function formatPaiseShort(value: Paise): string {
  const abs = Math.abs(value);
  if (!Number.isSafeInteger(value) || abs < LAKH) return formatPaise(value);
  // Hundredths, as a whole number. What rounds up to 100 lakh is written as 1 crore.
  const lakhs = Math.round(abs / (LAKH / 100));
  const [hundredths, unit] =
    lakhs < 10_000 ? [lakhs, "L"] : [Math.round(abs / (CRORE / 100)), "Cr"];
  const part = String(hundredths % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  const whole = groupIndian(String(Math.floor(hundredths / 100)));
  return `${value < 0 ? "-" : ""}₹${whole}${part ? `.${part}` : ""} ${unit}`;
}

/** 125050 → "1250.50": the value to put back into an amount field. */
export function paiseToInput(value: Paise): string {
  return formatPaise(value, { symbol: false }).replace(/,/g, "");
}

/** Adds amounts exactly. Throws instead of losing precision. */
export function addPaise(...values: Paise[]): Paise {
  let total = 0;
  for (const value of values) {
    if (!Number.isSafeInteger(value))
      throw new MoneyError("Not a whole number of paise.");
    total += value;
    if (!Number.isSafeInteger(total))
      throw new MoneyError("Total is too large.");
  }
  return total;
}
