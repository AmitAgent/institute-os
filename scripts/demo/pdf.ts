import PDFDocument from "pdfkit";
/** A one-page PDF with a heading, for study material and bills. */
export function simplePdf(
  title: string,
  lines = ["Demo document. Everything in it is invented."],
): Promise<Uint8Array> {
  return new Promise((done) => {
    const doc = new PDFDocument({ size: "A4", margin: 60 });
    const parts: Buffer[] = [];
    doc.on("data", (b: Buffer) => parts.push(b));
    doc.on("end", () => done(new Uint8Array(Buffer.concat(parts))));
    doc.fontSize(20).text(title).moveDown().fontSize(12);
    for (const l of lines) doc.text(l);
    doc.end();
  });
}
