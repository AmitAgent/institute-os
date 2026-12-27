import PDFDocument from "pdfkit";
import { createWriter, registerFonts } from "@/lib/pdf/writer";
import { drawBrandHead, type PaperBrand } from "@/lib/pdf/brand";
import { loadPaperBrand } from "@/modules/tenancy/paper-brand";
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
import { addPaise, formatPaiseOnPaper } from "./money";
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
          ? `${formatPaiseOnPaper(l.amountPaise)} ${m.reversed}`
          : formatPaiseOnPaper(l.amountPaise),
      ]),
      empty: receipt.lines.length === 0 ? m.noLines : null,
    },
    totals: [
      [m.amountReceived, formatPaiseOnPaper(receipt.amountPaise)],
      [m.applied, formatPaiseOnPaper(applied)],
      [m.notApplied, formatPaiseOnPaper(receipt.amountPaise - applied)],
      // Phase 42: stored at payment time, so a reprint never changes. Older receipts print without it.
      ...(receipt.balanceAfterPaise === null
        ? []
        : receipt.balanceAfterPaise < 0
          ? [
              [
                m.advanceAfter,
                formatPaiseOnPaper(-receipt.balanceAfterPaise),
              ] as [string, string],
            ]
          : [
              [
                m.balanceAfter,
                formatPaiseOnPaper(receipt.balanceAfterPaise),
              ] as [string, string],
            ]),
    ],
    footer: m.footer.replace(
      "{date}",
      formatDate(printedAt, institute.timeZone),
    ),
  };
}

export { scriptRuns } from "@/lib/pdf/writer";

const PAGE = { width: 420, height: 595, margin: 32 }; // A5 portrait, in points.
const MUTED = "#4b5563";
const ALERT = "#b91c1c";

/** Renders the document to PDF bytes. Fixed metadata dates keep the output reproducible. */
export async function renderReceiptPdf(
  document: ReceiptDocument,
  createdAt: Date,
  /** Logo and main colour (ADR-0102). */
  brand: PaperBrand | null = null,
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
  registerFonts(pdf);
  const chunks: Buffer[] = [];
  pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<void>((resolve, reject) => {
    pdf.on("end", resolve);
    pdf.on("error", reject);
  });

  const left = PAGE.margin;
  const width = PAGE.width - PAGE.margin * 2;
  const { write, rule } = createWriter(pdf, { left, width });

  drawBrandHead(pdf, brand, {
    left,
    width,
    logoSize: 44,
    text: (box) => {
      write(document.institute.name, { ...box, size: 15, bold: true });
      for (const detail of document.institute.details)
        write(detail, { x: box.x, width: box.width, size: 9, color: MUTED });
    },
  });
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
    await loadPaperBrand(db, context.tenantId),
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
