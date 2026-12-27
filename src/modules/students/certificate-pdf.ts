import "server-only";
import PDFDocument from "pdfkit";
import { drawBand, drawLogo, type PaperBrand } from "@/lib/pdf/brand";
import { registerFonts, scriptRuns } from "@/lib/pdf/writer";
import type { CertificatePdfData, IdCardPdfData } from "./certificates";

/**
 * Printable certificate (A4 landscape) and ID card (credit-card size) for Phase 75 (ADR-0080). Built on demand, never
 * stored. Each carries its serial or card number and the verification code; a revoked or ended one says so across it.
 */
function write(
  pdf: PDFKit.PDFDocument,
  text: string,
  o: { size: number; bold?: boolean; width: number; align?: "center" | "left" },
) {
  pdf.fontSize(o.size);
  const runs = scriptRuns(text);
  runs.forEach((run, i) => {
    pdf.font(
      run.devanagari
        ? o.bold
          ? "devaBold"
          : "devaRegular"
        : o.bold
          ? "bold"
          : "regular",
    );
    pdf.text(run.text, {
      continued: i < runs.length - 1,
      width: o.width,
      align: o.align ?? "left",
    });
  });
}

function collect(pdf: PDFKit.PDFDocument): Promise<Buffer> {
  const chunks: Buffer[] = [];
  pdf.on("data", (c: Buffer) => chunks.push(c));
  return new Promise((resolve, reject) => {
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
  });
}

const FIXED = new Date("2026-01-01T00:00:00Z");

export async function renderDocumentPdf(
  data: CertificatePdfData | IdCardPdfData,
  verifyUrl: string,
  /** Printed on ID cards (ADR-0102): the logo and a band in the main colour. */
  brand: PaperBrand | null = null,
): Promise<Buffer> {
  if (data.kind === "certificate") {
    const pdf = new PDFDocument({
      size: "A4",
      layout: "landscape",
      margin: 56,
      info: { Title: data.title, Creator: "Institute OS", CreationDate: FIXED },
    });
    registerFonts(pdf);
    const done = collect(pdf);
    const width = pdf.page.width - 112;
    pdf
      .rect(28, 28, pdf.page.width - 56, pdf.page.height - 56)
      .stroke("#334155");
    pdf.fillColor("#111827");
    pdf.moveDown(2);
    write(pdf, data.institute, {
      size: 16,
      bold: true,
      width,
      align: "center",
    });
    pdf.moveDown(1.5);
    write(pdf, data.title, { size: 26, bold: true, width, align: "center" });
    pdf.moveDown(2);
    write(pdf, data.body, { size: 14, width, align: "center" });
    pdf.moveDown(3);
    pdf.fillColor("#4b5563");
    write(pdf, `${data.serial} · Issued on ${data.issuedOn}`, {
      size: 10,
      width,
      align: "center",
    });
    write(pdf, `Verify: ${verifyUrl} · Code ${data.code}`, {
      size: 10,
      width,
      align: "center",
    });
    if (data.revoked) {
      pdf.moveDown(1);
      pdf.fillColor("#b91c1c");
      write(pdf, "REVOKED", { size: 28, bold: true, width, align: "center" });
    }
    pdf.end();
    return done;
  }
  // ID-1 card size: 85.6 x 54 mm.
  const pdf = new PDFDocument({
    size: [242.6, 153],
    margin: 12,
    info: {
      Title: `ID card ${data.cardNumber}`,
      Creator: "Institute OS",
      CreationDate: FIXED,
    },
  });
  registerFonts(pdf);
  const done = collect(pdf);
  const width = 242.6 - 24;
  drawBand(pdf, brand, 5);
  const logo = drawLogo(pdf, brand, 242.6 - 12 - 34, 12, 34);
  pdf.fillColor("#111827");
  write(pdf, data.institute, {
    size: 10,
    bold: true,
    width: logo ? width - 40 : width,
  });
  pdf.moveDown(0.4);
  write(pdf, data.fullName, { size: 12, bold: true, width });
  write(pdf, data.group, { size: 8, width });
  if (data.admissionNumber)
    write(pdf, `Admission no. ${data.admissionNumber}`, { size: 8, width });
  write(pdf, `Card ${data.cardNumber} · valid until ${data.validUntil}`, {
    size: 8,
    width,
  });
  if (data.instituteContact)
    write(pdf, `If found, call ${data.instituteContact}`, { size: 7, width });
  pdf.fillColor("#4b5563");
  write(pdf, `Verify ${verifyUrl} · ${data.code}`, { size: 6, width });
  if (!data.active) {
    pdf.fillColor("#b91c1c");
    write(pdf, "NOT VALID", { size: 14, bold: true, width });
  }
  pdf.end();
  return done;
}
