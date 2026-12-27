import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type {
  PublishedPaper,
  PublishedSubject,
  ReportCardTemplateRow,
} from "@/lib/db/schema";
import type { StorageAdapter } from "@/integrations/storage/types";
import { zipFiles } from "@/lib/zip";
import { messages } from "@/lib/messages";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { signedFileLink, storeFile } from "@/modules/files/files";
import { receiptInstitute } from "@/modules/finance/receipt-pdf";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { canTeachGroup } from "@/modules/staff";
import { formatDate } from "@/modules/students/format";
import { loadLogo } from "@/modules/tenancy/logo";
import { readablePrimary } from "@/modules/tenancy/theme";
import type { TenantConfig } from "@/modules/tenancy/types";
import { ExaminationNotFoundError } from "./errors";
import {
  fromHundredths,
  gradeFor,
  percentHundredths,
  toHundredths,
  type Band,
} from "./grading";
import { parseSheetGroupKey, sheetGroupKey, type SheetGroup } from "./marks";
import {
  renderReportCardPdf,
  type ReportCardDocument,
} from "./report-card-pdf";
import { overseesExams } from "./setup";
import { idSchema } from "./validators";

/**
 * Report cards (Phase 41, ADR-0049). A card is for one examination, or for a term made of several examinations (a
 * `report_card_templates` row). It is built ONLY from published results: the current version of each examination's
 * results for the student's section or batch. Generated PDFs are stored privately (files module, purpose
 * `report_card`) and reached only through five-minute links after a permission check; regenerating adds a version.
 * Server only: imported directly, never through the examinations index.
 */
const m = messages.reportCards;
const tpl = schema.reportCardTemplates;
const rc = schema.reportCards;
const rem = schema.reportCardRemarks;
const ex = schema.examinations;
const pub = schema.resultPublications;
const ps = schema.resultPublicationStudents;

export type CardKey = { templateId: string } | { examinationId: string };

/** "t:<id>" for a term card, "e:<id>" for one examination: the card in a link or form. */
export function cardParam(key: CardKey): string {
  return "templateId" in key ? `t:${key.templateId}` : `e:${key.examinationId}`;
}
export function parseCardParam(
  value: string | null | undefined,
): CardKey | null {
  const match = /^([te]):(.+)$/.exec(value ?? "");
  if (!match || !idSchema.safeParse(match[2]).success) return null;
  return match[1] === "t"
    ? { templateId: match[2]! }
    : { examinationId: match[2]! };
}
export type CardInstitute = {
  name: string;
  details: string[];
  timeZone: string;
  logoPath: string | null;
  /** The main colour, printed as a band (ADR-0102). */
  color?: string;
};

export function cardInstitute(config: TenantConfig): CardInstitute {
  return {
    ...receiptInstitute(config),
    logoPath: config.branding.logoPath,
    color: readablePrimary(config.branding.primaryColor),
  };
}

/** The logo uploaded on the super admin site (Phase 81), or null when the institute has none or one from /public. */
const uploadedLogo = async (
  db: Database,
  tenantId: string,
  institute: CardInstitute,
) => (await loadLogo(db, tenantId, institute.logoPath))?.bytes ?? null;

export class ReportCardError extends Error {
  constructor(
    readonly reason:
      | "mixed_exams"
      | "not_found"
      | "not_in_group"
      | "remarks_off"
      | "nothing_ready"
      | "no_cards",
  ) {
    super(m.errors[reason]);
    this.name = "ReportCardError";
  }
}

// ---------------------------------------------------------------- pure

const plain = (v: string) => fromHundredths(toHundredths(v));

export type CardExamInput = {
  name: string;
  papers: PublishedPaper[];
  result: {
    subjects: PublishedSubject[];
    complete: boolean;
    totalObtained: string | null;
    totalMax: string | null;
    percent: string | null;
    grade: string | null;
    passed: boolean | null;
  };
};

export type CardInput = {
  institute: CardInstitute;
  title: string;
  studentName: string;
  admissionNumber: string | null;
  groupLabel: string;
  programLabel: string;
  exams: CardExamInput[];
  bands: readonly Band[];
  attendance: { attended: number; counted: number } | null;
  remark: { enabled: boolean; text: string | null };
  printedAt: Date;
};

/** Everything printed on a card, from published results only. Pure. A missing mark prints "—", never zero. */
export function reportCardDocument(input: CardInput): ReportCardDocument {
  const subjects: { id: string; name: string }[] = [];
  for (const exam of input.exams)
    for (const p of exam.papers)
      if (!subjects.some((s) => s.id === p.subjectId))
        subjects.push({ id: p.subjectId, name: p.subjectName });
  const rows = subjects.map((subject) => [
    subject.name,
    ...input.exams.map((exam) => {
      const paper = exam.papers.find((p) => p.subjectId === subject.id);
      if (!paper) return "";
      const r = exam.result.subjects.find((s) => s.paperId === paper.paperId);
      if (r?.absent) return m.absent;
      if (!r || r.marks === null) return m.missing;
      return `${plain(r.marks)} / ${plain(paper.maxMarks)}`;
    }),
  ]);
  const complete = input.exams.every(
    (e) => e.result.complete && e.result.totalObtained !== null,
  );
  let totals: [string, string][];
  if (!complete) totals = [[m.total, m.incomplete]];
  else {
    const obtained = input.exams.reduce(
      (s, e) => s + toHundredths(e.result.totalObtained!),
      0,
    );
    const max = input.exams.reduce(
      (s, e) => s + toHundredths(e.result.totalMax!),
      0,
    );
    const percent = max > 0 ? percentHundredths(obtained, max) : 0;
    const grade =
      input.exams.length === 1
        ? input.exams[0]!.result.grade
        : input.bands.length
          ? gradeFor(percent, input.bands)
          : null;
    totals = [
      [m.total, `${fromHundredths(obtained)} / ${fromHundredths(max)}`],
      [m.percentage, `${fromHundredths(percent)}%`],
      [m.grade, grade ?? "—"],
    ];
    if (input.exams.length === 1 && input.exams[0]!.result.passed !== null)
      totals.push([
        m.result,
        input.exams[0]!.result.passed ? m.passed : m.notPassed,
      ]);
  }
  const attendance = input.attendance
    ? input.attendance.counted === 0
      ? m.attendanceNone
      : m.attendance
          .replace("{attended}", String(input.attendance.attended))
          .replace("{counted}", String(input.attendance.counted))
          .replace(
            "{percent}",
            fromHundredths(
              percentHundredths(
                input.attendance.attended,
                input.attendance.counted,
              ),
            ),
          )
    : null;
  return {
    institute: {
      name: input.institute.name,
      details: input.institute.details,
      logoPath: input.institute.logoPath,
    },
    title: input.title,
    fields: [
      [
        m.student,
        input.admissionNumber
          ? `${input.studentName} (${input.admissionNumber})`
          : input.studentName,
      ],
      [m.group, input.groupLabel],
      [m.program, input.programLabel],
    ],
    head: [m.subject, ...input.exams.map((e) => e.name)],
    rows,
    totals,
    attendance,
    remark: input.remark.enabled
      ? { label: m.remark, text: input.remark.text }
      : null,
    signatures: [m.signTeacher, m.signPrincipal, m.signGuardian],
    footer: m.footer.replace(
      "{date}",
      formatDate(input.printedAt, input.institute.timeZone),
    ),
  };
}

/** A file name for a card: the student's name and the card title, without characters a file system refuses. */
export function cardFileName(studentName: string, title: string): string {
  const clean = (s: string) =>
    s
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
  return `${clean(studentName)} - ${clean(title)}.pdf`;
}

// ---------------------------------------------------------------- templates

const dayString = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-31.");
export const templateSchema = z
  .object({
    name: z.string().trim().min(1, "Give the card a name.").max(80),
    examinationIds: z
      .array(idSchema)
      .min(1, "Choose at least one examination.")
      .max(12, "A term card takes up to 12 examinations."),
    remarksEnabled: z.boolean(),
    attendanceFrom: dayString.or(z.literal("")).optional(),
    attendanceTo: dayString.or(z.literal("")).optional(),
  })
  .refine((v) => Boolean(v.attendanceFrom) === Boolean(v.attendanceTo), {
    path: ["attendanceTo"],
    message: "Give both attendance dates, or neither.",
  })
  .refine(
    (v) =>
      !v.attendanceFrom ||
      !v.attendanceTo ||
      v.attendanceFrom <= v.attendanceTo,
    { path: ["attendanceTo"], message: "The end date is before the start." },
  );
export type TemplateInput = z.input<typeof templateSchema>;

/** The examinations' common program and branch; they must also share their kind and grade scale. */
async function checkTemplateExams(
  db: DbExecutor,
  context: AccessContext,
  examinationIds: string[],
): Promise<{ branchId: string; branchProgramId: string }> {
  const ids = [...new Set(examinationIds)];
  const rows = await db
    .select({
      id: ex.id,
      branchProgramId: ex.branchProgramId,
      branchId: ex.branchId,
      kind: ex.kind,
      gradeScaleId: ex.gradeScaleId,
    })
    .from(ex)
    .where(and(eq(ex.tenantId, context.tenantId), inArray(ex.id, ids)));
  if (rows.length !== ids.length) throw new ExaminationNotFoundError();
  const { branchId, branchProgramId } = rows[0]!;
  if (
    rows.some(
      (r) =>
        r.branchProgramId !== branchProgramId ||
        r.kind !== rows[0]!.kind ||
        r.gradeScaleId !== rows[0]!.gradeScaleId,
    )
  )
    throw new ReportCardError("mixed_exams");
  if (!canAccessBranch(context, branchId)) throw new ExaminationNotFoundError();
  return { branchId, branchProgramId };
}

export async function createReportCardTemplate(
  db: Database,
  context: AccessContext,
  input: TemplateInput,
): Promise<{ id: string }> {
  assertCan(context, "exams.manage");
  const data = templateSchema.parse(input);
  return db.transaction(async (tx) => {
    const { branchId, branchProgramId } = await checkTemplateExams(
      tx,
      context,
      data.examinationIds,
    );
    const [row] = await tx
      .insert(tpl)
      .values({
        tenantId: context.tenantId,
        branchProgramId,
        branchId,
        name: data.name,
        examinationIds: [...new Set(data.examinationIds)],
        remarksEnabled: data.remarksEnabled,
        attendanceFrom: data.attendanceFrom || null,
        attendanceTo: data.attendanceTo || null,
        createdByUserId: context.userId,
      })
      .returning({ id: tpl.id });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "report_card_template.created",
      resourceType: "report_card_template",
      resourceId: row!.id,
      newValues: {
        name: data.name,
        examinations: data.examinationIds.length,
        remarksEnabled: data.remarksEnabled,
      },
      requestId: context.requestId ?? null,
    });
    return { id: row!.id };
  });
}

async function templateRow(
  db: DbExecutor,
  context: AccessContext,
  templateId: string,
): Promise<ReportCardTemplateRow> {
  const id = idSchema.safeParse(templateId);
  if (!id.success) throw new ReportCardError("not_found");
  const [row] = await db
    .select()
    .from(tpl)
    .where(and(eq(tpl.tenantId, context.tenantId), eq(tpl.id, id.data)));
  if (!row || !canAccessBranch(context, row.branchId))
    throw new ReportCardError("not_found");
  return row;
}

export async function updateReportCardTemplate(
  db: Database,
  context: AccessContext,
  templateId: string,
  input: TemplateInput,
): Promise<void> {
  assertCan(context, "exams.manage");
  const data = templateSchema.parse(input);
  await db.transaction(async (tx) => {
    const row = await templateRow(tx, context, templateId);
    const exams = await checkTemplateExams(tx, context, data.examinationIds);
    if (exams.branchProgramId !== row.branchProgramId)
      throw new ReportCardError("mixed_exams");
    await tx
      .update(tpl)
      .set({
        name: data.name,
        examinationIds: [...new Set(data.examinationIds)],
        remarksEnabled: data.remarksEnabled,
        attendanceFrom: data.attendanceFrom || null,
        attendanceTo: data.attendanceTo || null,
      })
      .where(and(eq(tpl.tenantId, context.tenantId), eq(tpl.id, row.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "report_card_template.updated",
      resourceType: "report_card_template",
      resourceId: row.id,
      previousValues: {
        name: row.name,
        examinations: row.examinationIds.length,
        remarksEnabled: row.remarksEnabled,
      },
      newValues: {
        name: data.name,
        examinations: data.examinationIds.length,
        remarksEnabled: data.remarksEnabled,
      },
      requestId: context.requestId ?? null,
    });
  });
}

export async function archiveReportCardTemplate(
  db: Database,
  context: AccessContext,
  templateId: string,
): Promise<void> {
  assertCan(context, "exams.manage");
  await db.transaction(async (tx) => {
    const row = await templateRow(tx, context, templateId);
    if (row.archivedAt) return;
    await tx
      .update(tpl)
      .set({ archivedAt: new Date() })
      .where(and(eq(tpl.tenantId, context.tenantId), eq(tpl.id, row.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "report_card_template.archived",
      resourceType: "report_card_template",
      resourceId: row.id,
      requestId: context.requestId ?? null,
    });
  });
}

export type TemplateView = {
  id: string;
  name: string;
  branchProgramId: string;
  examinations: { id: string; name: string }[];
  remarksEnabled: boolean;
  attendanceFrom: string | null;
  attendanceTo: string | null;
};

/** Term cards in the person's branches (exams.read; teachers see them to write remarks). */
export async function listReportCardTemplates(
  db: Database,
  context: AccessContext,
): Promise<TemplateView[]> {
  assertCan(context, "exams.read");
  const rows = await db
    .select()
    .from(tpl)
    .where(and(eq(tpl.tenantId, context.tenantId), isNull(tpl.archivedAt)))
    .orderBy(asc(tpl.name));
  const visible = rows.filter((r) => canAccessBranch(context, r.branchId));
  const examIds = [...new Set(visible.flatMap((r) => r.examinationIds))];
  const names = new Map(
    examIds.length
      ? (
          await db
            .select({ id: ex.id, name: ex.name })
            .from(ex)
            .where(
              and(eq(ex.tenantId, context.tenantId), inArray(ex.id, examIds)),
            )
        ).map((r) => [r.id, r.name])
      : [],
  );
  return visible.map((r) => ({
    id: r.id,
    name: r.name,
    branchProgramId: r.branchProgramId,
    examinations: r.examinationIds.map((id) => ({
      id,
      name: names.get(id) ?? "",
    })),
    remarksEnabled: r.remarksEnabled,
    attendanceFrom: r.attendanceFrom,
    attendanceTo: r.attendanceTo,
  }));
}

// ---------------------------------------------------------------- the card and its students

type Card = {
  key: CardKey;
  keyId: string;
  title: string;
  branchId: string;
  branchProgramId: string;
  exams: { id: string; name: string; gradeScaleId: string }[];
  remarksEnabled: boolean;
  attendance: { from: string; to: string } | null;
};

async function resolveCard(
  db: DbExecutor,
  context: AccessContext,
  key: CardKey,
): Promise<Card> {
  if ("templateId" in key) {
    const row = await templateRow(db, context, key.templateId);
    const exams = await db
      .select({
        id: ex.id,
        name: ex.name,
        gradeScaleId: ex.gradeScaleId,
        startsOn: ex.startsOn,
        createdAt: ex.createdAt,
      })
      .from(ex)
      .where(
        and(
          eq(ex.tenantId, context.tenantId),
          inArray(ex.id, row.examinationIds),
        ),
      )
      .orderBy(sql`${ex.startsOn} nulls last`, asc(ex.createdAt));
    return {
      key: { templateId: row.id },
      keyId: row.id,
      title: row.name,
      branchId: row.branchId,
      branchProgramId: row.branchProgramId,
      exams,
      remarksEnabled: row.remarksEnabled,
      attendance:
        row.attendanceFrom && row.attendanceTo
          ? { from: row.attendanceFrom, to: row.attendanceTo }
          : null,
    };
  }
  const id = idSchema.safeParse(key.examinationId);
  if (!id.success) throw new ExaminationNotFoundError();
  const [exam] = await db
    .select({
      id: ex.id,
      name: ex.name,
      gradeScaleId: ex.gradeScaleId,
      branchId: ex.branchId,
      branchProgramId: ex.branchProgramId,
    })
    .from(ex)
    .where(and(eq(ex.tenantId, context.tenantId), eq(ex.id, id.data)));
  if (!exam || !canAccessBranch(context, exam.branchId))
    throw new ExaminationNotFoundError();
  return {
    key: { examinationId: exam.id },
    keyId: exam.id,
    title: m.examTitle.replace("{exam}", exam.name),
    branchId: exam.branchId,
    branchProgramId: exam.branchProgramId,
    exams: [exam],
    remarksEnabled: true,
    attendance: null,
  };
}

const keyColumns = (key: CardKey) =>
  "templateId" in key
    ? { templateId: key.templateId, examinationId: null }
    : { templateId: null, examinationId: key.examinationId };
const keyWhere = (
  t: typeof rc | typeof rem,
  key: CardKey,
): ReturnType<typeof eq> =>
  "templateId" in key
    ? eq(t.templateId, key.templateId)
    : eq(t.examinationId, key.examinationId);

type CardStudent = {
  enrollmentId: string;
  studentId: string;
  fullName: string;
  admissionNumber: string | null;
  /** Per examination of the card (same order): the published result, or null when there is none. */
  results: (CardExamInput["result"] | null)[];
  publicationIds: string[];
};

/** The students of a group with each examination's CURRENT published result. Nothing else is read. */
async function groupStudents(
  db: DbExecutor,
  tenantId: string,
  card: Card,
  group: SheetGroup,
) {
  const publications = await db
    .select({
      id: pub.id,
      examinationId: pub.examinationId,
      papers: pub.papers,
    })
    .from(pub)
    .where(
      and(
        eq(pub.tenantId, tenantId),
        inArray(
          pub.examinationId,
          card.exams.map((e) => e.id),
        ),
        "sectionId" in group
          ? eq(pub.sectionId, group.sectionId)
          : eq(pub.batchId, group.batchId),
        inArray(pub.status, ["published", "corrected"]),
      ),
    );
  const byExam = card.exams.map(
    (e) => publications.find((p) => p.examinationId === e.id) ?? null,
  );
  const st = schema.students;
  const rows = publications.length
    ? await db
        .select({
          publicationId: ps.publicationId,
          enrollmentId: ps.enrollmentId,
          studentId: ps.studentId,
          fullName: st.fullName,
          admissionNumber: st.admissionNumber,
          subjects: ps.subjects,
          complete: ps.complete,
          totalObtained: ps.totalObtained,
          totalMax: ps.totalMax,
          percent: ps.percent,
          grade: ps.grade,
          passed: ps.passed,
        })
        .from(ps)
        .innerJoin(
          st,
          and(eq(st.tenantId, ps.tenantId), eq(st.id, ps.studentId)),
        )
        .where(
          and(
            eq(ps.tenantId, tenantId),
            inArray(
              ps.publicationId,
              publications.map((p) => p.id),
            ),
          ),
        )
        .orderBy(asc(st.fullName))
    : [];
  const students = new Map<string, CardStudent>();
  for (const r of rows) {
    const s = students.get(r.enrollmentId) ?? {
      enrollmentId: r.enrollmentId,
      studentId: r.studentId,
      fullName: r.fullName,
      admissionNumber: r.admissionNumber,
      results: card.exams.map(() => null),
      publicationIds: [],
    };
    const index = byExam.findIndex((p) => p?.id === r.publicationId);
    s.results[index] = {
      subjects: r.subjects,
      complete: r.complete,
      totalObtained: r.totalObtained,
      totalMax: r.totalMax,
      percent: r.percent,
      grade: r.grade,
      passed: r.passed,
    };
    s.publicationIds.push(r.publicationId);
    students.set(r.enrollmentId, s);
  }
  return { byExam, students: [...students.values()] };
}

async function groupLabelOf(
  db: DbExecutor,
  tenantId: string,
  group: SheetGroup,
): Promise<{ label: string; program: string } | null> {
  if ("sectionId" in group) {
    const sec = schema.schoolSections;
    const cls = schema.schoolClasses;
    const [r] = await db
      .select({ c: cls.name, s: sec.name, bp: cls.branchProgramId })
      .from(sec)
      .innerJoin(
        cls,
        and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
      )
      .where(and(eq(sec.tenantId, tenantId), eq(sec.id, group.sectionId)));
    return r ? { label: `${r.c} ${r.s}`, program: r.bp } : null;
  }
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const [r] = await db
    .select({ c: course.name, b: bat.name, bp: course.branchProgramId })
    .from(bat)
    .innerJoin(
      course,
      and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
    )
    .where(and(eq(bat.tenantId, tenantId), eq(bat.id, group.batchId)));
  return r ? { label: `${r.c} – ${r.b}`, program: r.bp } : null;
}

async function programLabel(
  db: DbExecutor,
  tenantId: string,
  branchProgramId: string,
): Promise<string> {
  const bp = schema.branchPrograms;
  const br = schema.branches;
  const pr = schema.programs;
  const [r] = await db
    .select({ b: br.name, p: pr.name })
    .from(bp)
    .innerJoin(br, and(eq(br.tenantId, bp.tenantId), eq(br.id, bp.branchId)))
    .innerJoin(pr, and(eq(pr.tenantId, bp.tenantId), eq(pr.id, bp.programId)))
    .where(and(eq(bp.tenantId, tenantId), eq(bp.id, branchProgramId)));
  return r ? `${r.b} · ${r.p}` : "";
}

/** Present and late count as attended; leave is left out; only submitted registers. */
async function attendanceFor(
  db: DbExecutor,
  tenantId: string,
  enrollmentId: string,
  range: { from: string; to: string },
): Promise<{ attended: number; counted: number }> {
  const s = schema.attendanceSessions;
  const r = schema.attendanceRecords;
  const [row] = await db
    .select({
      attended: sql<number>`count(*) filter (where ${r.status} in ('present', 'late'))::int`,
      counted: sql<number>`count(*) filter (where ${r.status} in ('present', 'late', 'absent'))::int`,
    })
    .from(r)
    .innerJoin(s, and(eq(s.tenantId, r.tenantId), eq(s.id, r.sessionId)))
    .where(
      and(
        eq(r.tenantId, tenantId),
        eq(r.enrollmentId, enrollmentId),
        eq(s.status, "submitted"),
        sql`${s.sessionDate} between ${range.from} and ${range.to}`,
      ),
    );
  return { attended: row?.attended ?? 0, counted: row?.counted ?? 0 };
}

async function bandsOf(
  db: DbExecutor,
  tenantId: string,
  gradeScaleId: string,
): Promise<Band[]> {
  const b = schema.gradeScaleBands;
  return db
    .select({ minPercent: b.minPercent, grade: b.grade })
    .from(b)
    .where(and(eq(b.tenantId, tenantId), eq(b.scaleId, gradeScaleId)));
}

async function remarksOf(
  db: DbExecutor,
  tenantId: string,
  key: CardKey,
  enrollmentIds: string[],
): Promise<Map<string, string>> {
  if (enrollmentIds.length === 0) return new Map();
  const rows = await db
    .select({ enrollmentId: rem.enrollmentId, remark: rem.remark })
    .from(rem)
    .where(
      and(
        eq(rem.tenantId, tenantId),
        keyWhere(rem, key),
        inArray(rem.enrollmentId, enrollmentIds),
      ),
    );
  return new Map(rows.map((r) => [r.enrollmentId, r.remark]));
}

type LatestCard = {
  id: string;
  enrollmentId: string;
  version: number;
  generatedAt: Date;
  publicationIds: string[];
  remark: string | null;
  fileId: string;
};

async function latestCards(
  db: DbExecutor,
  tenantId: string,
  key: CardKey,
  enrollmentIds: string[],
): Promise<Map<string, LatestCard>> {
  if (enrollmentIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: rc.id,
      enrollmentId: rc.enrollmentId,
      version: rc.version,
      generatedAt: rc.generatedAt,
      publicationIds: rc.publicationIds,
      remark: rc.remark,
      fileId: rc.fileId,
    })
    .from(rc)
    .where(
      and(
        eq(rc.tenantId, tenantId),
        keyWhere(rc, key),
        inArray(rc.enrollmentId, enrollmentIds),
      ),
    )
    .orderBy(desc(rc.version));
  const out = new Map<string, LatestCard>();
  for (const r of rows)
    if (!out.has(r.enrollmentId)) out.set(r.enrollmentId, r);
  return out;
}

/** Oversight staff in the branch, or a teacher of the group. */
async function mayReadGroup(
  db: Database,
  context: AccessContext,
  group: SheetGroup,
) {
  return overseesExams(context) || canTeachGroup(db, context, group);
}

function parseGroup(groupKey: string): SheetGroup {
  const group = parseSheetGroupKey(groupKey);
  if (!group) throw new ExaminationNotFoundError();
  return group;
}

export type CardStudentStatus = "ready" | "not_published";
export type ReportCardPreview = {
  card: { title: string; keyId: string; isTerm: boolean };
  groupKey: string;
  groupLabel: string;
  remarksEnabled: boolean;
  /** Examinations of the card whose results for this group are not published (current version). */
  unpublishedExams: string[];
  students: {
    enrollmentId: string;
    fullName: string;
    status: CardStudentStatus;
    complete: boolean;
    remark: string | null;
    latest: { id: string; version: number; generatedAt: Date } | null;
    /** The latest card was made from the same published results and remark. */
    upToDate: boolean;
  }[];
};

/** What a bulk generation would do for a section or batch. Teachers of the group may look (to write remarks). */
export async function previewReportCards(
  db: Database,
  context: AccessContext,
  key: CardKey,
  groupKey: string,
): Promise<ReportCardPreview> {
  assertCan(context, "exams.read");
  const card = await resolveCard(db, context, key);
  const group = parseGroup(groupKey);
  if (!(await mayReadGroup(db, context, group)))
    throw new ExaminationNotFoundError();
  const labels = await groupLabelOf(db, context.tenantId, group);
  if (!labels || labels.program !== card.branchProgramId)
    throw new ExaminationNotFoundError();
  const { byExam, students } = await groupStudents(
    db,
    context.tenantId,
    card,
    group,
  );
  const ids = students.map((s) => s.enrollmentId);
  const remarks = await remarksOf(db, context.tenantId, card.key, ids);
  const latest = await latestCards(db, context.tenantId, card.key, ids);
  return {
    card: {
      title: card.title,
      keyId: card.keyId,
      isTerm: "templateId" in card.key,
    },
    groupKey: sheetGroupKey(group),
    groupLabel: labels.label,
    remarksEnabled: card.remarksEnabled,
    unpublishedExams: card.exams
      .filter((_, i) => byExam[i] === null)
      .map((e) => e.name),
    students: students.map((s) => {
      const ready = s.results.every((r) => r !== null);
      const last = latest.get(s.enrollmentId) ?? null;
      const remark = card.remarksEnabled
        ? (remarks.get(s.enrollmentId) ?? null)
        : null;
      return {
        enrollmentId: s.enrollmentId,
        fullName: s.fullName,
        status: ready ? "ready" : "not_published",
        complete: s.results.every((r) => r?.complete ?? false),
        remark,
        latest: last
          ? {
              id: last.id,
              version: last.version,
              generatedAt: last.generatedAt,
            }
          : null,
        upToDate:
          !!last &&
          sameIds(last.publicationIds, s.publicationIds) &&
          (last.remark ?? null) === remark,
      };
    }),
  };
}

const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

async function documentFor(
  db: DbExecutor,
  tenantId: string,
  card: Card,
  byExam: ({ papers: PublishedPaper[] } | null)[],
  student: CardStudent,
  labels: { label: string },
  institute: CardInstitute,
  remark: string | null,
  now: Date,
) {
  return reportCardDocument({
    institute,
    title: card.title,
    studentName: student.fullName,
    admissionNumber: student.admissionNumber,
    groupLabel: labels.label,
    programLabel: await programLabel(db, tenantId, card.branchProgramId),
    exams: card.exams.map((e, i) => ({
      name: e.name,
      papers: byExam[i]!.papers,
      result: student.results[i]!,
    })),
    bands: await bandsOf(db, tenantId, card.exams[0]!.gradeScaleId),
    attendance: card.attendance
      ? await attendanceFor(db, tenantId, student.enrollmentId, card.attendance)
      : null,
    remark: { enabled: card.remarksEnabled, text: remark },
    printedAt: now,
  });
}

/**
 * One student's card as it would be generated now, not stored: the preview before a bulk run. Same permission as
 * generating.
 */
export async function previewReportCardPdf(
  db: Database,
  context: AccessContext,
  input: { key: CardKey; groupKey: string; enrollmentId: string },
  institute: CardInstitute,
  now: Date = new Date(),
): Promise<{ fileName: string; bytes: Buffer }> {
  assertCan(context, "exams.report_cards");
  const card = await resolveCard(db, context, input.key);
  const group = parseGroup(input.groupKey);
  const labels = await groupLabelOf(db, context.tenantId, group);
  if (!labels || labels.program !== card.branchProgramId)
    throw new ExaminationNotFoundError();
  const { byExam, students } = await groupStudents(
    db,
    context.tenantId,
    card,
    group,
  );
  const student = students.find((s) => s.enrollmentId === input.enrollmentId);
  if (!student) throw new ReportCardError("not_in_group");
  if (student.results.some((r) => r === null))
    throw new ReportCardError("nothing_ready");
  const remarks = await remarksOf(db, context.tenantId, card.key, [
    student.enrollmentId,
  ]);
  const document = await documentFor(
    db,
    context.tenantId,
    card,
    byExam,
    student,
    labels,
    institute,
    card.remarksEnabled ? (remarks.get(student.enrollmentId) ?? null) : null,
    now,
  );
  return {
    fileName: cardFileName(student.fullName, card.title),
    bytes: await renderReportCardPdf(
      document,
      now,
      await uploadedLogo(db, context.tenantId, institute),
      institute.color,
    ),
  };
}

export type GenerateOutcome = {
  generated: number;
  unchanged: number;
  notPublished: number;
};

/**
 * Generates the card of every student of a section or batch whose results for every examination of the card are
 * published, stores each privately and records a new version. A student whose latest card was made from the same
 * published results and remark is left as it is unless `regenerate` is set. Each card is its own transaction: one
 * failure does not undo the others.
 */
export async function generateReportCards(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  input: { key: CardKey; groupKey: string; regenerate?: boolean },
  institute: CardInstitute,
  now: Date = new Date(),
): Promise<GenerateOutcome> {
  assertCan(context, "exams.report_cards");
  const card = await resolveCard(db, context, input.key);
  const group = parseGroup(input.groupKey);
  const labels = await groupLabelOf(db, context.tenantId, group);
  if (!labels || labels.program !== card.branchProgramId)
    throw new ExaminationNotFoundError();
  const { byExam, students } = await groupStudents(
    db,
    context.tenantId,
    card,
    group,
  );
  const ready = students.filter((s) => s.results.every((r) => r !== null));
  if (ready.length === 0) throw new ReportCardError("nothing_ready");
  const ids = ready.map((s) => s.enrollmentId);
  const remarks = await remarksOf(db, context.tenantId, card.key, ids);
  const latest = await latestCards(db, context.tenantId, card.key, ids);
  const outcome: GenerateOutcome = {
    generated: 0,
    unchanged: 0,
    notPublished: students.length - ready.length,
  };
  const logo = await uploadedLogo(db, context.tenantId, institute);
  for (const student of ready) {
    const remark = card.remarksEnabled
      ? (remarks.get(student.enrollmentId) ?? null)
      : null;
    const last = latest.get(student.enrollmentId);
    if (
      !input.regenerate &&
      last &&
      sameIds(last.publicationIds, student.publicationIds) &&
      (last.remark ?? null) === remark
    ) {
      outcome.unchanged += 1;
      continue;
    }
    const document = await documentFor(
      db,
      context.tenantId,
      card,
      byExam,
      student,
      labels,
      institute,
      remark,
      now,
    );
    const bytes = await renderReportCardPdf(
      document,
      now,
      logo,
      institute.color,
    );
    await db.transaction(async (tx) => {
      // One generation at a time per card and student: versions never collide.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`report_card:${card.keyId}:${student.enrollmentId}`}, 0))`,
      );
      const file = await storeFile(tx, storage, context, {
        purpose: "report_card",
        name: cardFileName(student.fullName, card.title),
        bytes,
      });
      const [{ next }] = (await tx
        .select({
          next: sql<number>`coalesce(max(${rc.version}), 0)::int + 1`,
        })
        .from(rc)
        .where(
          and(
            eq(rc.tenantId, context.tenantId),
            keyWhere(rc, card.key),
            eq(rc.enrollmentId, student.enrollmentId),
          ),
        )) as [{ next: number }];
      await tx.insert(rc).values({
        tenantId: context.tenantId,
        ...keyColumns(card.key),
        enrollmentId: student.enrollmentId,
        studentId: student.studentId,
        sectionId: "sectionId" in group ? group.sectionId : null,
        batchId: "batchId" in group ? group.batchId : null,
        branchId: card.branchId,
        version: next,
        fileId: file.id,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        publicationIds: student.publicationIds,
        remark,
        generatedByUserId: context.userId,
        generatedAt: now,
      });
    });
    outcome.generated += 1;
  }
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "report_cards.generated",
    resourceType:
      "templateId" in card.key ? "report_card_template" : "examination",
    resourceId: card.keyId,
    newValues: { groupKey: sheetGroupKey(group), ...outcome },
    requestId: context.requestId ?? null,
  });
  return outcome;
}

/** Every student's latest card of a section or batch in one zip. Audited; nothing is stored. */
export async function downloadReportCardsZip(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  input: { key: CardKey; groupKey: string },
  now: Date = new Date(),
): Promise<{ fileName: string; bytes: Buffer }> {
  assertCan(context, "exams.report_cards");
  const card = await resolveCard(db, context, input.key);
  const group = parseGroup(input.groupKey);
  const labels = await groupLabelOf(db, context.tenantId, group);
  if (!labels || labels.program !== card.branchProgramId)
    throw new ExaminationNotFoundError();
  const st = schema.students;
  const f = schema.storedFiles;
  const rows = await db
    .selectDistinctOn([rc.enrollmentId], {
      id: rc.id,
      fullName: st.fullName,
      storageKey: f.storageKey,
    })
    .from(rc)
    .innerJoin(st, and(eq(st.tenantId, rc.tenantId), eq(st.id, rc.studentId)))
    .innerJoin(f, and(eq(f.tenantId, rc.tenantId), eq(f.id, rc.fileId)))
    .where(
      and(
        eq(rc.tenantId, context.tenantId),
        keyWhere(rc, card.key),
        "sectionId" in group
          ? eq(rc.sectionId, group.sectionId)
          : eq(rc.batchId, group.batchId),
      ),
    )
    .orderBy(rc.enrollmentId, desc(rc.version));
  if (rows.length === 0) throw new ReportCardError("no_cards");
  const files = [];
  for (const r of rows.sort((a, b) => a.fullName.localeCompare(b.fullName))) {
    if (!r.storageKey.startsWith(`tenants/${context.tenantId}/`)) continue;
    const bytes = await storage.get(r.storageKey);
    if (bytes)
      files.push({ name: cardFileName(r.fullName, card.title), bytes });
  }
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "report_cards.downloaded",
    resourceType:
      "templateId" in card.key ? "report_card_template" : "examination",
    resourceId: card.keyId,
    newValues: { groupKey: sheetGroupKey(group), cards: files.length },
    requestId: context.requestId ?? null,
  });
  return {
    fileName: `${cardFileName(labels.label, card.title).replace(/\.pdf$/, "")}.zip`,
    bytes: zipFiles(files, now),
  };
}

/** A five-minute link to one stored card, for oversight staff in its branch or a teacher of its group. Audited. */
export async function reportCardLink(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  cardId: string,
): Promise<string | null> {
  assertCan(context, "exams.read");
  const id = idSchema.safeParse(cardId);
  if (!id.success) return null;
  const [row] = await db
    .select({
      fileId: rc.fileId,
      branchId: rc.branchId,
      sectionId: rc.sectionId,
      batchId: rc.batchId,
    })
    .from(rc)
    .where(and(eq(rc.tenantId, context.tenantId), eq(rc.id, id.data)));
  if (!row || !canAccessBranch(context, row.branchId)) return null;
  const group: SheetGroup = row.sectionId
    ? { sectionId: row.sectionId }
    : { batchId: row.batchId! };
  if (
    !can(context, "exams.report_cards") &&
    !(await mayReadGroup(db, context, group))
  )
    return null;
  return signedFileLink(db, storage, context, row.fileId, "report_card.staff");
}

// ---------------------------------------------------------------- remarks

const remarkSchema = z
  .string()
  .trim()
  .max(400, "Keep the remark to 400 characters.");

/**
 * Saves (or, when empty, removes) a teacher's remark for one student on one card. Oversight staff, or a teacher of
 * the group with exams.enter. Printed the next time the card is generated.
 */
export async function saveReportCardRemark(
  db: Database,
  context: AccessContext,
  input: {
    key: CardKey;
    groupKey: string;
    enrollmentId: string;
    remark: string;
  },
): Promise<void> {
  assertCan(context, "exams.read");
  const card = await resolveCard(db, context, input.key);
  if (!card.remarksEnabled) throw new ReportCardError("remarks_off");
  const group = parseGroup(input.groupKey);
  const teacher = !overseesExams(context);
  if (
    teacher &&
    (!can(context, "exams.enter") || !(await canTeachGroup(db, context, group)))
  )
    throw new ExaminationNotFoundError();
  const remark = remarkSchema.parse(input.remark);
  const { students } = await groupStudents(db, context.tenantId, card, group);
  const student = students.find((s) => s.enrollmentId === input.enrollmentId);
  if (!student) throw new ReportCardError("not_in_group");
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: rem.id, remark: rem.remark })
      .from(rem)
      .where(
        and(
          eq(rem.tenantId, context.tenantId),
          keyWhere(rem, card.key),
          eq(rem.enrollmentId, student.enrollmentId),
        ),
      )
      .for("update");
    if ((existing?.remark ?? "") === remark) return;
    if (!remark) {
      await tx.delete(rem).where(eq(rem.id, existing!.id));
    } else if (existing) {
      await tx
        .update(rem)
        .set({ remark, writtenByUserId: context.userId })
        .where(eq(rem.id, existing.id));
    } else {
      await tx.insert(rem).values({
        tenantId: context.tenantId,
        ...keyColumns(card.key),
        enrollmentId: student.enrollmentId,
        remark,
        writtenByUserId: context.userId,
      });
    }
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: remark
        ? "report_card.remark_saved"
        : "report_card.remark_removed",
      resourceType: "student_enrollment",
      resourceId: student.enrollmentId,
      // The remark itself is not copied into the audit log.
      newValues: { card: card.keyId, length: remark.length },
      requestId: context.requestId ?? null,
    });
  });
}

// ---------------------------------------------------------------- parents

export type GuardianReportCard = {
  id: string;
  enrollmentId: string;
  title: string;
  version: number;
  generatedAt: Date;
};

/**
 * The latest card of each kind for these enrollments, only when every result version it printed is still current
 * (a card made from a withdrawn or superseded result is not offered). The caller has ALREADY checked that the parent
 * may see results of these enrollments.
 */
export async function latestCardsForEnrollments(
  db: DbExecutor,
  tenantId: string,
  enrollmentIds: string[],
): Promise<GuardianReportCard[]> {
  if (enrollmentIds.length === 0) return [];
  const rows = await db
    .selectDistinctOn(
      [rc.enrollmentId, sql`coalesce(${rc.templateId}, ${rc.examinationId})`],
      {
        id: rc.id,
        enrollmentId: rc.enrollmentId,
        version: rc.version,
        generatedAt: rc.generatedAt,
        publicationIds: rc.publicationIds,
        templateName: tpl.name,
        examName: ex.name,
      },
    )
    .from(rc)
    .leftJoin(
      tpl,
      and(eq(tpl.tenantId, rc.tenantId), eq(tpl.id, rc.templateId)),
    )
    .leftJoin(
      ex,
      and(eq(ex.tenantId, rc.tenantId), eq(ex.id, rc.examinationId)),
    )
    .where(
      and(eq(rc.tenantId, tenantId), inArray(rc.enrollmentId, enrollmentIds)),
    )
    .orderBy(
      rc.enrollmentId,
      sql`coalesce(${rc.templateId}, ${rc.examinationId})`,
      desc(rc.version),
    );
  const allPubs = [...new Set(rows.flatMap((r) => r.publicationIds))];
  const current = new Set(
    allPubs.length
      ? (
          await db
            .select({ id: pub.id })
            .from(pub)
            .where(
              and(
                eq(pub.tenantId, tenantId),
                inArray(pub.id, allPubs),
                inArray(pub.status, ["published", "corrected"]),
              ),
            )
        ).map((r) => r.id)
      : [],
  );
  return rows
    .filter((r) => r.publicationIds.every((p) => current.has(p)))
    .map((r) => ({
      id: r.id,
      enrollmentId: r.enrollmentId,
      title: r.templateName ?? m.examTitle.replace("{exam}", r.examName ?? ""),
      version: r.version,
      generatedAt: r.generatedAt,
    }))
    .sort((a, b) => b.generatedAt.getTime() - a.generatedAt.getTime());
}

/** The stored file of a card offered to a guardian (see `latestCardsForEnrollments`). Caller checked access. */
export async function guardianCardFileId(
  db: DbExecutor,
  tenantId: string,
  enrollmentIds: string[],
  cardId: string,
): Promise<string | null> {
  const id = idSchema.safeParse(cardId);
  if (!id.success) return null;
  const offered = await latestCardsForEnrollments(db, tenantId, enrollmentIds);
  if (!offered.some((c) => c.id === id.data)) return null;
  const [row] = await db
    .select({ fileId: rc.fileId })
    .from(rc)
    .where(and(eq(rc.tenantId, tenantId), eq(rc.id, id.data)));
  return row?.fileId ?? null;
}

export type GroupCards = {
  key: CardKey;
  title: string;
  isTerm: boolean;
  groups: { groupKey: string; label: string }[];
};

/** Cards that can be made in the person's branches: each examination, and each term card, with its groups. */
export async function listCardChoices(
  db: Database,
  context: AccessContext,
): Promise<GroupCards[]> {
  assertCan(context, "exams.read");
  const pubs = await db
    .select({
      examinationId: pub.examinationId,
      examName: ex.name,
      branchId: ex.branchId,
      sectionId: pub.sectionId,
      batchId: pub.batchId,
    })
    .from(pub)
    .innerJoin(
      ex,
      and(eq(ex.tenantId, pub.tenantId), eq(ex.id, pub.examinationId)),
    )
    .where(
      and(
        eq(pub.tenantId, context.tenantId),
        inArray(pub.status, ["published", "corrected"]),
      ),
    )
    .orderBy(desc(pub.publishedAt))
    .limit(500);
  const visible = [];
  for (const p of pubs) {
    if (!canAccessBranch(context, p.branchId)) continue;
    const group: SheetGroup = p.sectionId
      ? { sectionId: p.sectionId }
      : { batchId: p.batchId! };
    if (await mayReadGroup(db, context, group)) visible.push({ ...p, group });
  }
  const labels = new Map<string, string>();
  for (const v of visible) {
    const k = sheetGroupKey(v.group);
    if (!labels.has(k))
      labels.set(
        k,
        (await groupLabelOf(db, context.tenantId, v.group))?.label ?? "",
      );
  }
  const out: GroupCards[] = [];
  for (const v of visible) {
    let entry = out.find(
      (o) =>
        "examinationId" in o.key && o.key.examinationId === v.examinationId,
    );
    if (!entry) {
      entry = {
        key: { examinationId: v.examinationId },
        title: v.examName,
        isTerm: false,
        groups: [],
      };
      out.push(entry);
    }
    const k = sheetGroupKey(v.group);
    if (!entry.groups.some((g) => g.groupKey === k))
      entry.groups.push({ groupKey: k, label: labels.get(k)! });
  }
  for (const t of await listReportCardTemplates(db, context)) {
    const groups = new Map<string, string>();
    for (const v of visible)
      if (t.examinations.some((e) => e.id === v.examinationId))
        groups.set(sheetGroupKey(v.group), labels.get(sheetGroupKey(v.group))!);
    out.unshift({
      key: { templateId: t.id },
      title: t.name,
      isTerm: true,
      groups: [...groups].map(([groupKey, label]) => ({ groupKey, label })),
    });
  }
  return out;
}
