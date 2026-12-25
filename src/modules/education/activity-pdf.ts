import "server-only";
import PDFDocument from "pdfkit";
import { registerFonts, scriptRuns } from "@/lib/pdf/writer";
import type { ActivityType } from "@/lib/db/schema/activities";
import type { Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import type { AccessContext } from "@/modules/identity-access/policy";
import { getActivity } from "./activities";
import type { ActivityContent } from "./activity-content";
import { pictureList, picturePaths } from "./pictures";

/**
 * Printable worksheet of an activity (Phase 61, ADR-0066): A4, Latin and Devanagari text each in its own font,
 * space to write under every question. The student copy has no answers; the teacher copy ends with an answer key.
 * Built on demand, never stored; every download is audited.
 */
export type Block = {
  /** `picture`: the text is the words for built-in pictures (ADR-0098). */
  kind: "title" | "heading" | "text" | "muted" | "space" | "picture";
  text: string;
};

export function worksheetBlocks(
  input: {
    title: string;
    subjectName: string;
    conceptTitle: string;
    type: ActivityType;
    content: ActivityContent;
  },
  answers: boolean,
): Block[][] {
  const { content } = input;
  const page: Block[] = [
    { kind: "title", text: input.title },
    { kind: "muted", text: `${input.subjectName} · ${input.conceptTitle}` },
    {
      kind: "muted",
      text: "Name: ______________________    Date: ____________",
    },
  ];
  if (content.text) page.push({ kind: "text", text: content.text });
  for (const p of content.points ?? [])
    page.push({ kind: "text", text: `• ${p.text}` });
  (content.steps ?? []).forEach((s, i) =>
    page.push({ kind: "text", text: `Step ${i + 1}. ${s.text}` }),
  );
  if (input.type === "worked_example" && content.answer)
    page.push({ kind: "heading", text: `Answer: ${content.answer}` });
  for (const l of content.labels ?? [])
    page.push({ kind: "text", text: `• ${l.text}` });
  if (content.materials?.length)
    page.push({
      kind: "muted",
      text: `You need: ${content.materials.join(", ")}`,
    });
  (content.questions ?? []).forEach((q, i) => {
    page.push({ kind: "heading", text: `${i + 1}. ${q.prompt}` });
    if (q.picture) page.push({ kind: "picture", text: q.picture });
    q.options.forEach((o, j) => {
      page.push({
        kind: "text",
        text: `   ${String.fromCharCode(65 + j)}. ${o}`,
      });
      const picture = q.optionPictures?.[j];
      if (picture) page.push({ kind: "picture", text: picture });
    });
    if (q.hint) page.push({ kind: "muted", text: `Hint: ${q.hint}` });
    page.push({
      kind: "space",
      text: q.type === "long_answer" || q.type === "worked_problem" ? "6" : "2",
    });
  });
  if (!answers || !content.questions?.length) return [page];
  const key: Block[] = [{ kind: "title", text: `Answer key: ${input.title}` }];
  content.questions.forEach((q, i) => {
    key.push({ kind: "heading", text: `${i + 1}. ${q.answer || q.rubric}` });
    key.push({ kind: "muted", text: `If wrong: ${q.feedback}` });
  });
  return [page, key];
}

const PICTURE_SIZE = 40;
const PICTURES_PER_ROW = 10;

function drawPictures(pdf: PDFKit.PDFDocument, spec: string) {
  const items = pictureList(spec);
  for (let start = 0; start < items.length; start += PICTURES_PER_ROW) {
    if (pdf.y + PICTURE_SIZE > pdf.page.height - 48) pdf.addPage();
    const top = pdf.y;
    items.slice(start, start + PICTURES_PER_ROW).forEach((item, i) => {
      const size = PICTURE_SIZE * item.scale;
      pdf.save();
      pdf.translate(
        60 + i * (PICTURE_SIZE + 6) + (PICTURE_SIZE - size) / 2,
        top + PICTURE_SIZE - size,
      );
      pdf.scale(size / 100);
      for (const p of picturePaths(item)) {
        const fill = p.fill === "main" ? item.color : p.fill;
        pdf
          .path(p.d)
          .lineCap("round")
          .lineWidth(p.width ?? 1);
        if (fill === "none") pdf.stroke(p.stroke);
        else if (p.stroke) pdf.fillAndStroke(fill, p.stroke);
        else pdf.fill(fill);
      }
      pdf.restore();
    });
    pdf.x = 48;
    pdf.y = top + PICTURE_SIZE + 6;
  }
}

export async function renderWorksheetPdf(
  title: string,
  pages: Block[][],
  createdAt: Date,
): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: "A4",
    margin: 48,
    info: {
      Title: title,
      Creator: "Institute OS",
      Producer: "Institute OS",
      CreationDate: createdAt,
      ModDate: createdAt,
    },
  });
  registerFonts(pdf);
  const chunks: Buffer[] = [];
  pdf.on("data", (c: Buffer) => chunks.push(c));
  const finished = new Promise<void>((resolve, reject) => {
    pdf.on("end", resolve);
    pdf.on("error", reject);
  });
  const style = {
    title: { size: 18, bold: true, gap: 8 },
    heading: { size: 12, bold: true, gap: 4 },
    text: { size: 11, bold: false, gap: 4 },
    muted: { size: 9, bold: false, gap: 4 },
  } as const;
  const width = pdf.page.width - 96;
  pages.forEach((blocks, index) => {
    if (index > 0) pdf.addPage();
    for (const block of blocks) {
      if (block.kind === "space") {
        pdf.moveDown(Number(block.text));
        continue;
      }
      if (block.kind === "picture") {
        drawPictures(pdf, block.text);
        continue;
      }
      const s = style[block.kind];
      pdf
        .fillColor(block.kind === "muted" ? "#4b5563" : "#111827")
        .fontSize(s.size);
      const runs = scriptRuns(block.text);
      runs.forEach((run, i) => {
        pdf.font(
          run.devanagari
            ? s.bold
              ? "devaBold"
              : "devaRegular"
            : s.bold
              ? "bold"
              : "regular",
        );
        pdf.text(run.text, { continued: i < runs.length - 1, width });
      });
      pdf.moveDown(s.gap / 10);
    }
  });
  pdf.end();
  await finished;
  return Buffer.concat(chunks);
}

/** The worksheet for a person who may read the activity, or null. */
export async function downloadWorksheet(
  db: Database,
  context: AccessContext,
  activityId: string,
  answers: boolean,
): Promise<{ bytes: Buffer; fileName: string } | null> {
  const view = await getActivity(db, context, activityId);
  if (!view) return null;
  const blocks = worksheetBlocks(
    {
      title: view.title,
      subjectName: view.subjectName,
      conceptTitle: view.conceptTitle,
      type: view.type,
      content: view.content,
    },
    answers,
  );
  const bytes = await renderWorksheetPdf(
    view.title,
    blocks,
    new Date("2026-01-01T00:00:00Z"),
  );
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "learning_activity.worksheet_downloaded",
    resourceType: "learning_activity",
    resourceId: view.id,
    newValues: { answers },
    requestId: context.requestId ?? null,
  });
  const safe =
    view.title
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "activity";
  return { bytes, fileName: `${safe}${answers ? "-teacher" : ""}.pdf` };
}
