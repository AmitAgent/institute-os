import type PDFKit from "pdfkit";
import type { WriteOptions } from "./writer";

/** What the institute's look adds to paper (ADR-0102): its logo, and a band in its main colour. Never the theme. */
export type PaperBrand = { logo: Buffer | null; color: string };

/** The coloured band at the top edge of the page. */
export function drawBand(
  pdf: PDFKit.PDFDocument,
  brand: PaperBrand | null,
  height: number,
): void {
  if (brand) pdf.rect(0, 0, pdf.page.width, height).fill(brand.color);
}

/** Draws the logo; false when there is none or the file cannot be read, and the paper is still printed. */
export function drawLogo(
  pdf: PDFKit.PDFDocument,
  brand: PaperBrand | null,
  x: number,
  y: number,
  size: number,
): boolean {
  if (!brand?.logo) return false;
  try {
    pdf.image(brand.logo, x, y, { fit: [size, size] });
    return true;
  } catch {
    return false;
  }
}

/** The band, the logo, and the institute's lines beside it. Leaves `pdf.y` below the taller of the two. */
export function drawBrandHead(
  pdf: PDFKit.PDFDocument,
  brand: PaperBrand | null,
  o: {
    left: number;
    width: number;
    logoSize: number;
    text: (box: Required<Pick<WriteOptions, "x" | "y" | "width">>) => void;
  },
): void {
  drawBand(pdf, brand, 6);
  const top = pdf.y;
  const indent = drawLogo(pdf, brand, o.left, top, o.logoSize)
    ? o.logoSize + 10
    : 0;
  o.text({ x: o.left + indent, y: top, width: o.width - indent });
  if (indent) pdf.y = Math.max(pdf.y, top + o.logoSize + 4);
}
