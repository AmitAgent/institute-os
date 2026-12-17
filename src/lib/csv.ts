/**
 * CSV for exports (Phase 42). RFC 4180 quoting, CRLF line ends, and a leading apostrophe on any cell that a
 * spreadsheet would run as a formula (=, +, -, @, tab, carriage return), so an exported name can never execute.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(
  head: string[],
  rows: (string | number | null | undefined)[][],
): string {
  return (
    [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n"
  );
}
