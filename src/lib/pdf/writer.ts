import { readFileSync } from "node:fs";
import path from "node:path";
import type PDFKit from "pdfkit";

/**
 * Shared PDF text helpers (receipts, Phase 18; report cards, Phase 41). Devanagari (with its joiners and marks) and the
 * rupee sign use Noto Sans Devanagari; everything else Noto Sans. Server only.
 */
const DEVANAGARI = /[ऀ-ॿ᳐-᳿꣠-ꣿ‌‍₹◌]/u;

export function scriptRuns(
  text: string,
): { text: string; devanagari: boolean }[] {
  const runs: { text: string; devanagari: boolean }[] = [];
  for (const char of text) {
    const last = runs.at(-1);
    // A space stays in the run it follows; both fonts have one.
    const devanagari =
      char === " " && last ? last.devanagari : DEVANAGARI.test(char);
    if (last && last.devanagari === devanagari) last.text += char;
    else runs.push({ text: char, devanagari });
  }
  return runs;
}

const FONT_FILES = {
  regular: "NotoSans-Regular-latin.woff",
  bold: "NotoSans-Bold-latin.woff",
  devaRegular: "NotoSansDevanagari-Regular.woff",
  devaBold: "NotoSansDevanagari-Bold.woff",
} as const;
type FontName = keyof typeof FONT_FILES;

let fontCache: Record<FontName, Buffer> | null = null;
function fonts(): Record<FontName, Buffer> {
  // Read once per process from the repository's assets/fonts (SIL Open Font License, see assets/fonts/OFL.txt).
  fontCache ??= Object.fromEntries(
    Object.entries(FONT_FILES).map(([name, file]) => [
      name,
      readFileSync(path.join(process.cwd(), "assets", "fonts", file)),
    ]),
  ) as Record<FontName, Buffer>;
  return fontCache;
}

export function registerFonts(pdf: PDFKit.PDFDocument): void {
  for (const [name, bytes] of Object.entries(fonts()))
    pdf.registerFont(name, bytes);
}

export type WriteOptions = {
  x?: number;
  y?: number;
  width?: number;
  size?: number;
  bold?: boolean;
  color?: string;
  align?: "left" | "right" | "center";
};

export const INK = "#111827";
export const MUTED = "#4b5563";

/**
 * A text writer for one document: mixed-script text on one baseline when it fits the box, wrapped otherwise. Moves
 * `pdf.y` below what it wrote.
 */
export function createWriter(
  pdf: PDFKit.PDFDocument,
  frame: { left: number; width: number },
) {
  const write = (text: string, options: WriteOptions = {}) => {
    const size = options.size ?? 10;
    const box = options.width ?? frame.width;
    const x = options.x ?? frame.left;
    const y = options.y ?? pdf.y;
    const fontOf = (run: { devanagari: boolean }): FontName =>
      run.devanagari
        ? options.bold
          ? "devaBold"
          : "devaRegular"
        : options.bold
          ? "bold"
          : "regular";
    const runs = scriptRuns(text).map((run) => ({
      ...run,
      width: pdf.font(fontOf(run)).fontSize(size).widthOfString(run.text),
    }));
    const total = runs.reduce((sum, run) => sum + run.width, 0);
    pdf.fillColor(options.color ?? INK);
    if (total <= box) {
      // One line: place each run on a shared baseline, so the two fonts line up and alignment counts every run.
      const align = options.align ?? "left";
      let cursor =
        align === "right"
          ? x + box - total
          : align === "center"
            ? x + (box - total) / 2
            : x;
      const baseline = y + size * 1.1;
      for (const run of runs) {
        pdf.font(fontOf(run)).fontSize(size).text(run.text, cursor, baseline, {
          lineBreak: false,
          baseline: "alphabetic",
        });
        cursor += run.width;
      }
      pdf.y = y + size * 1.45;
      return;
    }
    // Longer than the box (a long name or address): let it wrap, left-aligned.
    runs.forEach((run, i) => {
      pdf.font(fontOf(run)).fontSize(size);
      const opts = { width: box, continued: i < runs.length - 1 };
      if (i === 0) pdf.text(run.text, x, y, opts);
      else pdf.text(run.text, opts);
    });
  };
  const rule = () => {
    pdf
      .moveTo(frame.left, pdf.y + 4)
      .lineTo(frame.left + frame.width, pdf.y + 4)
      .lineWidth(0.5)
      .strokeColor("#9ca3af")
      .stroke();
    pdf.y += 10;
  };
  return { write, rule };
}
