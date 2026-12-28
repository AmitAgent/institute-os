import PDFDocument from "pdfkit";
import type { Database } from "@/lib/db";
import { messages } from "@/lib/messages";
import { drawBrandHead, type PaperBrand } from "@/lib/pdf/brand";
import { createWriter, MUTED, registerFonts } from "@/lib/pdf/writer";
import { fill } from "@/lib/text";
import { formatDay, formatPeriod } from "@/modules/finance/format";
import { addPaise, formatPaiseOnPaper } from "@/modules/finance/money";
import type { ReceiptInstitute } from "@/modules/finance/receipt-pdf";
import type { AccessContext } from "@/modules/identity-access/policy";
import { formatDate } from "@/modules/students/format";
import { loadPaperBrand } from "@/modules/tenancy/paper-brand";
import { auditSlip, type SalarySlip } from "./slips";

/**
 * The salary slip as a PDF, in English and Hindi (ADR-0109). Built on demand from the stored salary, like a fee receipt;
 * the file is kept nowhere. Server-only: import it from route handlers, never from the module's index.
 */
const m = messages.salary.slip;
type Line = [label: string, value: string];

export type SlipDocument = {
  title: string;
  institute: ReceiptInstitute;
  fields: Line[];
  earnings: Line[];
  deductions: Line[];
  net: Line;
  footer: string;
};

/** Everything printed, in order. Pure: the same salary gives the same slip. */
export function slipDocument(
  slip: SalarySlip,
  institute: ReceiptInstitute,
  printedAt: Date,
): SlipDocument {
  const money = formatPaiseOnPaper;
  const named = (kind: "allowance" | "deduction"): Line[] =>
    slip.items
      .filter((x) => x.kind === kind)
      .map((x) => [x.name, money(x.amountPaise)]);
  const fixed = slip.items
    .filter((x) => x.kind === "deduction")
    .reduce((sum, x) => addPaise(sum, x.amountPaise), 0);
  const taken: Line[] = [
    ...(slip.notEmployedPaise > 0
      ? [[m.notEmployed, money(slip.notEmployedPaise)] as Line]
      : []),
    ...(slip.leavePaise > 0
      ? [[m.withoutPay, money(slip.leavePaise)] as Line]
      : []),
    // A salary too small for all fixed deductions shows what was really taken, in one line.
    ...(fixed === slip.deductionsPaise
      ? named("deduction")
      : slip.deductionsPaise > 0
        ? [[m.deductions, money(slip.deductionsPaise)] as Line]
        : []),
    ...(slip.advancePaise > 0
      ? [[m.advance, money(slip.advancePaise)] as Line]
      : []),
  ];
  return {
    title: m.title,
    institute,
    fields: [
      [m.name, slip.staffName],
      [m.month, formatPeriod(slip.month)],
      [m.branch, slip.branchName],
      [m.daysEmployed, `${slip.employedDays} / ${slip.monthDays}`],
      [m.daysWithoutPay, String(slip.lostHalves / 2)],
      [m.paidLeave, String(slip.paidLeaveHalves / 2)],
      [m.paidOn, formatDay(slip.paidOn)],
      [m.method, slip.method ? m.methods[slip.method] : m.nothingPaid],
      ...(slip.reference ? [[m.reference, slip.reference] as Line] : []),
    ],
    earnings: [
      [m.monthly, money(slip.monthlyPaise)],
      ...named("allowance"),
      [m.total, money(addPaise(slip.monthlyPaise, slip.allowancesPaise))],
    ],
    deductions: [
      ...(taken.length > 0 ? taken : [[m.none, money(0)] as Line]),
      [
        m.total,
        money(
          addPaise(
            slip.notEmployedPaise,
            slip.leavePaise,
            slip.deductionsPaise,
            slip.advancePaise,
          ),
        ),
      ],
    ],
    net: [m.net, money(slip.netPaise)],
    footer: fill(m.footer, {
      date: formatDate(printedAt, institute.timeZone),
    }),
  };
}

const PAGE = { width: 595, height: 842, margin: 48 }; // A4: two languages need the width.
const AMOUNT = 120;

/** The metadata dates are given, so the same input gives the same bytes. */
export async function renderSlipPdf(
  document: SlipDocument,
  createdAt: Date,
  brand: PaperBrand | null = null,
): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: [PAGE.width, PAGE.height],
    margin: PAGE.margin,
    info: {
      Title: m.fileTitle,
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
  /** Two texts beside each other; the line is as high as the higher one. */
  const pair = (
    [label, value]: Line,
    first: number,
    options: { bold?: boolean; right?: boolean; muted?: boolean } = {},
  ) => {
    const y = pdf.y;
    write(label, {
      y,
      width: first - 8,
      ...(options.bold ? { bold: true } : {}),
      ...(options.muted ? { color: MUTED } : {}),
    });
    const bottom = pdf.y;
    write(value, {
      x: left + first,
      y,
      width: width - first,
      align: options.right ? "right" : "left",
      ...(options.bold ? { bold: true } : {}),
    });
    pdf.y = Math.max(pdf.y, bottom) + 3;
  };

  drawBrandHead(pdf, brand, {
    left,
    width,
    logoSize: 52,
    text: (box) => {
      write(document.institute.name, { ...box, size: 16, bold: true });
      for (const detail of document.institute.details)
        write(detail, { x: box.x, width: box.width, size: 9, color: MUTED });
    },
  });
  rule();
  write(document.title, { size: 14, bold: true, align: "center" });
  pdf.y += 10;
  for (const field of document.fields) pair(field, 210, { muted: true });
  for (const [title, lines] of [
    [m.earnings, document.earnings],
    [m.taken, document.deductions],
  ] as const) {
    rule();
    write(title, { size: 11, bold: true });
    pdf.y += 3;
    lines.forEach((line, i) =>
      pair(line, width - AMOUNT, { right: true, bold: i === lines.length - 1 }),
    );
  }
  rule();
  pair(document.net, width - AMOUNT, { right: true, bold: true });
  pdf.y += 16;
  write(document.footer, { size: 8, color: MUTED });
  pdf.end();
  await finished;
  return Buffer.concat(chunks);
}

/** The file for a slip the caller has ALREADY been allowed to see. Nothing is returned if the audit entry fails. */
export async function slipFileAfterAccessCheck(
  db: Database,
  context: AccessContext,
  slip: SalarySlip,
  institute: ReceiptInstitute,
  own: boolean,
  now: Date = new Date(),
): Promise<{ fileName: string; bytes: Buffer }> {
  const bytes = await renderSlipPdf(
    slipDocument(slip, institute, now),
    now,
    await loadPaperBrand(db, context.tenantId),
  );
  await auditSlip(db, context, slip, own);
  return { fileName: `salary-slip-${slip.month}.pdf`, bytes };
}
