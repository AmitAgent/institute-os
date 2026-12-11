import { readFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { Database } from "@/lib/db";
import { messages } from "@/lib/messages";
import { writeAuditLog } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { formatDate } from "@/modules/students/format";
import { formatDay, formatPeriod, paymentMethodLabel } from "./format";
import { addPaise, formatPaise } from "./money";
import type { TenantConfig } from "@/modules/tenancy/types";
import { getReceipt, type ReceiptView } from "./receipts";

/**
 * The PDF receipt (Phase 18A.2, ADR-0022). Built on demand, on the server, only from the stored receipt (`getReceipt`)
 * and the institute's stored details. Nothing is written to disk or storage; the only row written is the audit entry
 * for the download. Server-only: import this file directly from route handlers, never from client code or the finance
 * index.
 */
const m = messages.receipt;

export type ReceiptInstitute = {
  name: string;
  /** Address and contact lines, already joined, each non-empty. */
  details: string[];
  timeZone: string;
};

/** Everything printed on the receipt, in order. Pure: the same inputs give the same document. */
export type ReceiptDocument = {
  institute: { name: string; details: string[] };
  title: string;
  voidNotice: string | null;
  fields: [label: string, value: string][];
  table: {
    head: [string, string, string, string];
    rows: [string, string, string, string][];
    empty: string | null;
  };
  totals: [label: string, value: string][];
  footer: string;
};

export function receiptDocument(
  receipt: ReceiptView,
  institute: ReceiptInstitute,
  printedAt: Date,
): ReceiptDocument {
  const applied = receipt.lines
    .filter((l) => !l.reversed)
    .reduce((sum, l) => addPaise(sum, l.amountPaise), 0);
  return {
    institute: { name: institute.name, details: institute.details },
    title: m.title,
    voidNotice: receipt.status === "void" ? m.voidNotice : null,
    fields: [
      [m.number, receipt.receiptNumber],
      [m.issuedOn, formatDate(receipt.issuedAt, institute.timeZone)],
      [
        m.student,
        receipt.admissionNumber
          ? `${receipt.studentName} (${receipt.admissionNumber})`
          : receipt.studentName,
      ],
      [m.program, `${receipt.branchName} · ${receipt.programName}`],
      [m.receivedOn, formatDay(receipt.receivedOn)],
      [m.method, paymentMethodLabel(receipt.method)],
      [m.reference, receipt.reference ?? m.noReference],
      [m.collectedBy, receipt.collectedByName],
    ],
    table: {
      head: [m.colInvoice, m.colPeriod, m.colProgram, m.colAmount],
      rows: receipt.lines.map((l) => [
        l.invoiceNumber,
        formatPeriod(`${l.period}-01`),
        l.programName,
        l.reversed
          ? `${formatPaise(l.amountPaise)} ${m.reversed}`
          : formatPaise(l.amountPaise),
      ]),
      empty: receipt.lines.length === 0 ? m.noLines : null,
    },
    totals: [
      [m.amountReceived, formatPaise(receipt.amountPaise)],
      [m.applied, formatPaise(applied)],
      [m.notApplied, formatPaise(receipt.amountPaise - applied)],
    ],
    footer: m.footer.replace(
      "{date}",
      formatDate(printedAt, institute.timeZone),
    ),
  };
}

/** Devanagari (with its joiners and marks) and the rupee sign use the Devanagari font; everything else Noto Sans. */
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

const PAGE = { width: 420, height: 595, margin: 32 }; // A5 portrait, in points.
const INK = "#111827";
const MUTED = "#4b5563";
const ALERT = "#b91c1c";

/** Renders the document to PDF bytes. Fixed metadata dates keep the output reproducible. */
export async function renderReceiptPdf(
  document: ReceiptDocument,
  createdAt: Date,
): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: [PAGE.width, PAGE.height],
    margin: PAGE.margin,
    info: {
      Title: `${document.title} ${document.fields[0]?.[1] ?? ""}`.trim(),
      Creator: "Institute OS",
      Producer: "Institute OS",
      CreationDate: createdAt,
      ModDate: createdAt,
    },
  });
  for (const [name, bytes] of Object.entries(fonts())) {
    pdf.registerFont(name, bytes);
  }
  const chunks: Buffer[] = [];
  pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<void>((resolve, reject) => {
    pdf.on("end", resolve);
    pdf.on("error", reject);
  });

  const left = PAGE.margin;
  const width = PAGE.width - PAGE.margin * 2;
  const write = (
    text: string,
    options: {
      x?: number;
      y?: number;
      width?: number;
      size?: number;
      bold?: boolean;
      color?: string;
      align?: "left" | "right" | "center";
    } = {},
  ) => {
    const size = options.size ?? 10;
    const box = options.width ?? width;
    const x = options.x ?? left;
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
      .moveTo(left, pdf.y + 4)
      .lineTo(left + width, pdf.y + 4)
      .lineWidth(0.5)
      .strokeColor("#9ca3af")
      .stroke();
    pdf.y += 10;
  };

  write(document.institute.name, { size: 15, bold: true });
  for (const detail of document.institute.details) {
    write(detail, { size: 9, color: MUTED });
  }
  rule();
  write(document.title, { size: 13, bold: true, align: "center" });
  if (document.voidNotice) {
    pdf.y += 4;
    write(document.voidNotice, {
      size: 12,
      bold: true,
      color: ALERT,
      align: "center",
    });
  }
  pdf.y += 8;

  const labelWidth = 110;
  for (const [label, value] of document.fields) {
    const y = pdf.y;
    write(label, { x: left, y, width: labelWidth, size: 9, color: MUTED });
    const afterLabel = pdf.y;
    write(value, { x: left + labelWidth, y, width: width - labelWidth });
    pdf.y = Math.max(pdf.y, afterLabel) + 3;
  }
  rule();

  const columns = [
    { x: 0, w: 110, align: "left" as const },
    { x: 112, w: 70, align: "left" as const },
    { x: 184, w: 80, align: "left" as const },
    { x: 266, w: width - 266, align: "right" as const },
  ];
  const row = (cells: string[], bold: boolean) => {
    const y = pdf.y;
    let bottom = y;
    cells.forEach((cell, i) => {
      const c = columns[i]!;
      write(cell, {
        x: left + c.x,
        y,
        width: c.w,
        size: 9,
        bold,
        align: c.align,
      });
      bottom = Math.max(bottom, pdf.y);
    });
    pdf.y = bottom + 3;
  };
  row(document.table.head, true);
  for (const cells of document.table.rows) row(cells, false);
  if (document.table.empty)
    write(document.table.empty, { size: 9, color: MUTED });
  rule();

  for (const [label, value] of document.totals) {
    const y = pdf.y;
    write(label, { x: left, y, width: width - 120 });
    write(value, {
      x: left + width - 120,
      y,
      width: 120,
      bold: true,
      align: "right",
    });
    pdf.y += 3;
  }
  pdf.y += 12;
  write(document.footer, { size: 8, color: MUTED });

  pdf.end();
  await finished;
  return Buffer.concat(chunks);
}

/** The institute's printed details, from its stored settings. */
export function receiptInstitute(config: TenantConfig): ReceiptInstitute {
  const { settings } = config;
  const place = [settings.city, settings.state, settings.postalCode]
    .filter(Boolean)
    .join(", ");
  return {
    name: config.name,
    details: [
      settings.addressLine,
      place,
      [settings.contactPhone, settings.contactEmail]
        .filter(Boolean)
        .join(" · "),
    ].filter((line): line is string => Boolean(line)),
    timeZone: settings.timezone,
  };
}

/**
 * Builds the PDF for a receipt that the caller has ALREADY been allowed to see, and writes the download's audit row
 * before returning the bytes (if the audit write fails, nothing is returned). Used by the staff route below and by
 * the parent portal (Phase 19B), which add their own checks first.
 */
export async function receiptFileAfterAccessCheck(
  db: Database,
  context: AccessContext,
  receipt: ReceiptView,
  institute: ReceiptInstitute,
  now: Date,
  audit: Record<string, string> = {},
): Promise<{ fileName: string; bytes: Buffer }> {
  const bytes = await renderReceiptPdf(
    receiptDocument(receipt, institute, now),
    now,
  );
  await writeAuditLog(db, {
    ...auditBase(context),
    action: "receipt.downloaded",
    resourceType: "payment",
    resourceId: receipt.paymentId,
    newValues: {
      receiptId: receipt.id,
      receiptNumber: receipt.receiptNumber,
      status: receipt.status,
      ...audit,
    },
  });
  const safeName = receipt.receiptNumber.replace(/[^A-Za-z0-9._-]/g, "_");
  return { fileName: `${safeName}.pdf`, bytes };
}

/**
 * The receipt PDF for a payment, for someone with `fees.read` in its branch, or null. Every successful download
 * writes an audit row before the bytes are returned; if the audit write fails, nothing is returned.
 */
export async function downloadReceipt(
  db: Database,
  context: AccessContext,
  paymentId: string,
  institute: ReceiptInstitute,
  now: Date = new Date(),
): Promise<{ fileName: string; bytes: Buffer } | null> {
  assertCan(context, "fees.read");
  const receipt = await getReceipt(db, context, { paymentId });
  if (!receipt) return null;
  return receiptFileAfterAccessCheck(db, context, receipt, institute, now, {
    portal: "staff",
  });
}
