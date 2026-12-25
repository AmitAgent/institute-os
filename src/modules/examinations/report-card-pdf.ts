import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { createWriter, MUTED, registerFonts } from "@/lib/pdf/writer";

/**
 * The report card PDF (Phase 41, ADR-0049). Pure layout: `ReportCardDocument` is everything printed, built by the
 * service from published results only. Rendered on the server with the receipt fonts (Hindi names render). Server
 * only: never imported by client code or re-exported by the examinations index.
 */
export type ReportCardDocument = {
  institute: { name: string; details: string[]; logoPath: string | null };
  title: string;
  fields: [label: string, value: string][];
  /** Column heads: "Subject", then one per examination. */
  head: string[];
  /** One per subject: name, then one cell per examination ("45 / 50", "AB", "—" or ""). */
  rows: string[][];
  totals: [label: string, value: string][];
  attendance: string | null;
  remark: { label: string; text: string | null } | null;
  signatures: string[];
  footer: string;
};

const PAGE = { width: 595, height: 842, margin: 40 }; // A4 portrait, in points.

/** A logo that ships with the app: only a PNG or JPEG under /public, read from disk, never fetched. */
function logoBytes(logoPath: string | null): Buffer | null {
  if (
    !logoPath ||
    !/^\/[A-Za-z0-9._/-]+\.(png|jpe?g)$/i.test(logoPath) ||
    logoPath.includes("..")
  )
    return null;
  const full = path.join(process.cwd(), "public", logoPath);
  if (!full.startsWith(path.join(process.cwd(), "public")) || !existsSync(full))
    return null;
  try {
    return readFileSync(full);
  } catch {
    return null;
  }
}

export async function renderReportCardPdf(
  document: ReportCardDocument,
  createdAt: Date,
  /** The institute's uploaded logo (Phase 81), when it has one. */
  uploadedLogo: Buffer | null = null,
): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: [PAGE.width, PAGE.height],
    margin: PAGE.margin,
    info: {
      Title: document.title,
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

  const logo = uploadedLogo ?? logoBytes(document.institute.logoPath);
  const top = pdf.y;
  let textLeft = left;
  if (logo) {
    try {
      pdf.image(logo, left, top, { fit: [56, 56] });
      textLeft = left + 66;
    } catch {
      // An unreadable image is left out; the card is still printed.
    }
  }
  write(document.institute.name, {
    x: textLeft,
    y: top,
    width: width - (textLeft - left),
    size: 16,
    bold: true,
  });
  for (const detail of document.institute.details)
    write(detail, {
      x: textLeft,
      width: width - (textLeft - left),
      size: 9,
      color: MUTED,
    });
  pdf.y = Math.max(pdf.y, logo ? top + 60 : pdf.y);
  rule();
  write(document.title, { size: 14, bold: true, align: "center" });
  pdf.y += 6;

  const labelWidth = 120;
  for (const [label, value] of document.fields) {
    const y = pdf.y;
    write(label, { x: left, y, width: labelWidth, size: 9, color: MUTED });
    const afterLabel = pdf.y;
    write(value, { x: left + labelWidth, y, width: width - labelWidth });
    pdf.y = Math.max(pdf.y, afterLabel) + 2;
  }
  rule();

  // Subjects × examinations. The subject column takes what the examination columns leave.
  const examColumns = Math.max(1, document.head.length - 1);
  const examWidth = Math.min(90, Math.floor((width - 140) / examColumns));
  const subjectWidth = width - examWidth * examColumns;
  const row = (cells: string[], bold: boolean) => {
    const y = pdf.y;
    let bottom = y;
    cells.forEach((cell, i) => {
      const x = i === 0 ? left : left + subjectWidth + (i - 1) * examWidth;
      write(cell, {
        x,
        y,
        width: i === 0 ? subjectWidth - 6 : examWidth - 4,
        size: 9,
        bold,
        align: i === 0 ? "left" : "center",
      });
      bottom = Math.max(bottom, pdf.y);
    });
    pdf.y = bottom + 3;
  };
  row(document.head, true);
  for (const cells of document.rows) row(cells, false);
  rule();

  for (const [label, value] of document.totals) {
    const y = pdf.y;
    write(label, { x: left, y, width: width - 160 });
    write(value, {
      x: left + width - 160,
      y,
      width: 160,
      bold: true,
      align: "right",
    });
    pdf.y += 2;
  }
  if (document.attendance) {
    pdf.y += 4;
    write(document.attendance, { size: 10 });
  }
  if (document.remark) {
    pdf.y += 8;
    write(document.remark.label, { size: 9, color: MUTED });
    if (document.remark.text) write(document.remark.text, { size: 10 });
    else {
      // Room for a handwritten remark.
      for (let i = 0; i < 2; i += 1) {
        pdf.y += 14;
        rule();
      }
    }
  }

  // Signature lines near the bottom of the page.
  const signY = Math.max(pdf.y + 40, PAGE.height - PAGE.margin - 70);
  const slot = width / Math.max(1, document.signatures.length);
  document.signatures.forEach((label, i) => {
    const x = left + i * slot;
    pdf
      .moveTo(x + 10, signY)
      .lineTo(x + slot - 10, signY)
      .lineWidth(0.5)
      .strokeColor("#6b7280")
      .stroke();
    write(label, {
      x,
      y: signY + 4,
      width: slot,
      size: 9,
      color: MUTED,
      align: "center",
    });
  });
  write(document.footer, {
    x: left,
    y: PAGE.height - PAGE.margin - 20,
    size: 8,
    color: MUTED,
  });

  pdf.end();
  await finished;
  return Buffer.concat(chunks);
}
