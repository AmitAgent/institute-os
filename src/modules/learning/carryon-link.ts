import { readFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { StorageAdapter } from "@/integrations/storage/types";
import type { Database } from "@/lib/db";
import {
  CarryonError,
  loadApprovedLearningDraft,
  recordLibraryLink,
  type NotesContent,
  type QuizContent,
} from "@/modules/ai-carryon";
import { scriptRuns } from "@/modules/finance/receipt-pdf";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  archiveLearningItem,
  createLearningItem,
  parseLearningGroupKey,
} from "./items";
import { LearningGroupUnavailableError } from "./errors";

/**
 * The one way AI CarryON material reaches the learning library (Phase 36B, ADR-0043). The direction is ERP -> CarryON:
 * this module reads an APPROVED notes or quiz draft through CarryON's service and creates an UNPUBLISHED library
 * resource (a PDF) for a class or batch the person may give work to. Students and guardians see it only after a
 * person publishes it with the library's own controls, so there are two explicit approvals. CarryON code never
 * imports this module (ADR-0036 boundary).
 */

const FONT_FILES = {
  regular: "NotoSans-Regular-latin.woff",
  bold: "NotoSans-Bold-latin.woff",
  devaRegular: "NotoSansDevanagari-Regular.woff",
  devaBold: "NotoSansDevanagari-Bold.woff",
} as const;

export type LibraryBlock =
  | { kind: "title"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "text"; text: string }
  | { kind: "muted"; text: string };

/** Notes or quiz content as printable blocks. A quiz ends with an answer key on its own page. */
export function libraryBlocks(
  topic: string,
  kind: "notes" | "quiz",
  content: NotesContent | QuizContent,
): LibraryBlock[][] {
  if (kind === "notes") {
    const notes = content as NotesContent;
    const page: LibraryBlock[] = [
      { kind: "title", text: notes.title || topic },
    ];
    for (const section of notes.sections) {
      page.push({ kind: "heading", text: section.heading });
      for (const point of section.points)
        page.push({ kind: "text", text: `• ${point.text}` });
    }
    return [page];
  }
  const quiz = content as QuizContent;
  const letters = ["A", "B", "C", "D"];
  const questions: LibraryBlock[] = [{ kind: "title", text: `${topic}: quiz` }];
  quiz.questions.forEach((q, i) => {
    questions.push({ kind: "heading", text: `${i + 1}. ${q.question}` });
    q.options.forEach((o, j) =>
      questions.push({ kind: "text", text: `   ${letters[j]}. ${o}` }),
    );
  });
  const answers: LibraryBlock[] = [{ kind: "title", text: "Answer key" }];
  quiz.questions.forEach((q, i) =>
    answers.push({
      kind: "text",
      text: `${i + 1}. ${letters[q.answer]}: ${q.explanation}`,
    }),
  );
  return [questions, answers];
}

/** A4 PDF of the blocks, Latin and Devanagari text each in its own font. Fixed dates keep output reproducible. */
export async function renderLibraryPdf(
  title: string,
  pages: LibraryBlock[][],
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
  for (const [name, file] of Object.entries(FONT_FILES))
    pdf.registerFont(
      name,
      readFileSync(path.join(process.cwd(), "assets", "fonts", file)),
    );
  const chunks: Buffer[] = [];
  pdf.on("data", (c: Buffer) => chunks.push(c));
  const finished = new Promise<void>((resolve, reject) => {
    pdf.on("end", resolve);
    pdf.on("error", reject);
  });
  const style = {
    title: { size: 18, bold: true, gap: 10 },
    heading: { size: 13, bold: true, gap: 6 },
    text: { size: 11, bold: false, gap: 4 },
    muted: { size: 9, bold: false, gap: 4 },
  } as const;
  pages.forEach((blocks, index) => {
    if (index > 0) pdf.addPage();
    for (const block of blocks) {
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
        pdf.text(run.text, {
          continued: i < runs.length - 1,
          width: pdf.page.width - 96,
        });
      });
      pdf.moveDown(s.gap / 10);
    }
    pdf
      .fillColor("#4b5563")
      .font("regular")
      .fontSize(8)
      .text(
        "Prepared with AI CarryON from the lecture and approved by the teacher.",
        { width: pdf.page.width - 96 },
      );
  });
  pdf.end();
  await finished;
  return Buffer.concat(chunks);
}

export type LibraryLinkInput = {
  draftId: string;
  groupKey: string;
  subjectId?: string | null;
};

/**
 * Creates an unpublished learning resource from an approved CarryON notes or quiz draft (owner, who must also be able to
 * give work to the chosen class or batch). Returns the library item id. Losing a race to another link archives the
 * new item again.
 */
export async function sendCarryonDraftToLibrary(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  input: LibraryLinkInput,
): Promise<{ itemId: string }> {
  const draft = await loadApprovedLearningDraft(db, context, input.draftId);
  const group = parseLearningGroupKey(input.groupKey);
  if (!group) throw new LearningGroupUnavailableError();
  const kind = draft.kind as "notes" | "quiz";
  const title = `${draft.topic}: ${kind === "notes" ? "notes" : "quiz"}`.slice(
    0,
    150,
  );
  const createdAt = new Date();
  const bytes = await renderLibraryPdf(
    title,
    libraryBlocks(
      draft.topic,
      kind,
      draft.content as NotesContent | QuizContent,
    ),
    createdAt,
  );
  const { id } = await createLearningItem(
    db,
    storage,
    context,
    {
      kind: "resource",
      title,
      body: `Prepared with AI CarryON from the lecture (version ${draft.version}) and approved by the teacher.`,
      subjectId: input.subjectId ?? null,
      groups: [group],
      publish: false,
    },
    { name: `${kind}-${draft.version}.pdf`, bytes: new Uint8Array(bytes) },
  );
  if (!(await recordLibraryLink(db, context, draft.id, id))) {
    await archiveLearningItem(db, context, id);
    throw new CarryonError("learning_linked");
  }
  return { itemId: id };
}
