import { nameScore } from "../resolve";
import { pick, list } from "./clean";
import {
  type ScreenEnv,
  type ScreenTool,
  formOnly,
  matchNamed,
  recordId,
  found,
  ifCan,
  assertGroupInScope,
  groupInScope,
  plainGroup,
  assertWide,
  ownStudents,
  studentId,
  enrollmentId,
  group,
  groupIds,
  dayRange,
  ScreenRefusal,
  NOT_YOURS,
} from "./env";
import {
  listBatchRoster,
  listAssignmentsForEnrollment,
} from "@/modules/academics-coaching/assignments";
import { listBatches, getBatch } from "@/modules/academics-coaching/batches";
import {
  listCourses,
  getCourse,
  listCourseSubjects,
} from "@/modules/academics-coaching/courses";
import { getBatchSeats } from "@/modules/academics-coaching/seats";
import { listSubjectsForClass } from "@/modules/academics-school/class-subjects";
import {
  listSchoolClasses,
  getSchoolClass,
} from "@/modules/academics-school/classes";
import {
  countStudentsBySection,
  listSectionRoster,
  listPlacementsForEnrollment,
} from "@/modules/academics-school/placements";
import { getPromotionOptions } from "@/modules/academics-school/promotion";
import {
  listSchoolSections,
  getSchoolSection,
} from "@/modules/academics-school/sections";
import { listSubjects, getSubject } from "@/modules/academics-school/subjects";
import {
  listAcademicYears,
  getCurrentAcademicYear,
  getAcademicYear,
} from "@/modules/academics-school/years";
import {
  listMyAttendanceGroups,
  listMyRecentSessions,
  listSubmittedSessions,
  getAttendanceSheet,
} from "@/modules/attendance/sessions";
import { getLearningHistory } from "@/modules/continuity/history";
import { getWorkSheet } from "@/modules/continuity/statuses";
import {
  getExamAnalysis,
  listAnalysedStudents,
  getStudentTrend,
} from "@/modules/examinations/analysis";
import { listSharedClassTests } from "@/modules/examinations/class-test-shares";
import {
  getDistributionReport,
  listDistributableExams,
} from "@/modules/examinations/distribution";
import { listMyPapers, getMarkSheet } from "@/modules/examinations/marks";
import { getResultSettings } from "@/modules/examinations/publications";
import {
  listCardChoices,
  previewReportCards,
} from "@/modules/examinations/report-cards";
import { listExaminations, getExamination } from "@/modules/examinations/setup";
import {
  listReviewQueue,
  getExamResults,
} from "@/modules/examinations/workflow";
import { listRubrics } from "@/modules/growth-profile/rubrics";
import {
  listStudentSnapshots,
  getSnapshot,
} from "@/modules/growth-profile/snapshots";
import {
  listStaffLearningItems,
  getStaffLearningItem,
  listLearningGroupChoices,
} from "@/modules/learning/items";
import { listTeacherAssignments } from "@/modules/staff/assignments";
import { getStudentDocuments } from "@/modules/students/certificates";
import { listEnrollmentsForStudent } from "@/modules/students/enrollments";
import { listLinksForStudent } from "@/modules/students/links";
import { getStudent, listStudents } from "@/modules/students/students";
/** Classes, students, attendance, exams and homework screens (Phase 91, ADR-0100). */
const activeOnly = <T extends { archivedAt: Date | null }>(
  rows: readonly T[],
) => rows.filter((r) => !r.archivedAt);

const classes = async (e: ScreenEnv) =>
  activeOnly(await listSchoolClasses(e.db, e.context)).map((c) => ({
    id: c.id,
    label: c.name,
  }));

/** Students of one section or batch; only a teacher's own groups. */
async function roster(e: ScreenEnv, key: string) {
  await assertGroupInScope(e, key);
  const g = groupIds(key);
  if ("sectionId" in g) {
    const rows = await listSectionRoster(e.db, e.context, g.sectionId!);
    return list(rows, "fullName", "admissionNumber");
  }
  const rows = await listBatchRoster(e.db, e.context, g.batchId!);
  return list(rows, "studentName", "admissionNumber", "enrollmentStatus");
}

const teachersOf = (e: ScreenEnv, key: string) =>
  ifCan(e, "staff.read", async () => {
    const g = groupIds(key);
    const rows = await listTeacherAssignments(
      e.db,
      e.context,
      "sectionId" in g ? { sectionId: g.sectionId! } : { batchId: g.batchId! },
    );
    return list(rows, "staffName", "kind", "subjectName");
  });

const exams = async (e: ScreenEnv) =>
  (await listExaminations(e.db, e.context)).map((x) => ({
    id: x.id,
    label: `${x.name} ${x.groupLabel}`,
  }));

/** Published examinations the person may analyse: a teacher's are those of their own groups. */
async function analysedExam(e: ScreenEnv) {
  const choices = await listCardChoices(e.db, e.context);
  const items = choices.flatMap((c) =>
    "examinationId" in c.key
      ? [{ id: c.key.examinationId, label: c.title }]
      : [],
  );
  return matchNamed(items, e.args.record, "published examination").id;
}

const papers = async (e: ScreenEnv) => {
  const mine = await listMyPapers(e.db, e.context);
  const queue = await listReviewQueue(e.db, e.context);
  const all = [...mine, ...queue].flatMap((p) =>
    p.sheetId
      ? [
          {
            id: p.sheetId,
            label: `${p.examName} ${p.subjectName} ${p.groupLabel}`,
          },
        ]
      : [],
  );
  return [...new Map(all.map((p) => [p.id, p])).values()];
};

async function sessions(e: ScreenEnv, days: number, names = false) {
  const { from, to } = dayRange(e, days);
  const mine = await listMyRecentSessions(e.db, e.context, { days: 366 });
  // Registers with names: the classes this person teaches, unless they review whole branches.
  const others = !names || (await e.scope()).wide;
  const reviewed =
    others &&
    (await ifCan(e, "attendance.review", () =>
      listSubmittedSessions(e.db, e.context, { from, to }),
    ));
  const all = [
    ...new Map([...mine, ...(reviewed || [])].map((s) => [s.id, s])).values(),
  ];
  const label = e.args.group ? plainGroup((await group(e)).label) : null;
  return all
    .filter((s) => s.sessionDate >= from && s.sessionDate <= to)
    .filter((s) => !label || plainGroup(s.groupLabel) === label)
    .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));
}

const homework = async (e: ScreenEnv) =>
  (await listStaffLearningItems(e.db, e.context)).map((i) => ({
    id: i.id,
    label: i.title,
  }));

export const TEACHING_TOOLS: Record<string, ScreenTool> = {
  // ---------------------------------------------------------------- academics
  academics: {
    run: async (e) => ({
      current: await getCurrentAcademicYear(e.db, e.context).then(
        (y) => y && pick(y, "name", "startsOn", "endsOn"),
      ),
      years: list(
        await listAcademicYears(e.db, e.context, { includeArchived: true }),
        "name",
        "startsOn",
        "endsOn",
      ),
    }),
  },
  "academic-year": {
    record: "academic year name",
    run: async (e) => {
      const id = await recordId(e, "yearId", "academic year", async () =>
        (
          await listAcademicYears(e.db, e.context, { includeArchived: true })
        ).map((y) => ({ id: y.id, label: y.name })),
      );
      const year = found(await getAcademicYear(e.db, e.context, id));
      return pick(year, "name", "startsOn", "endsOn");
    },
  },
  classes: {
    run: async (e) =>
      list(
        activeOnly(await listSchoolClasses(e.db, e.context)),
        "name",
        "branchName",
        "programName",
      ),
  },
  class: {
    record: "class name",
    run: async (e) => {
      const id = await recordId(e, "classId", "class", () => classes(e));
      const klass = found(await getSchoolClass(e.db, e.context, id));
      const year = await getCurrentAcademicYear(e.db, e.context);
      const sections = year
        ? await listSchoolSections(e.db, e.context, {
            classId: klass.id,
            academicYearId: year.id,
          })
        : [];
      const counts = await ifCan(e, "students.read", () =>
        countStudentsBySection(
          e.db,
          e.context,
          sections.map((s) => s.id),
        ),
      );
      const subjects = await listSubjectsForClass(e.db, e.context, klass.id);
      return {
        ...pick(klass, "name", "branchName", "programName"),
        sections: sections.map((s) => ({
          name: s.name,
          students: counts?.get(s.id) ?? undefined,
        })),
        subjects: subjects.map((s) => s.name),
      };
    },
  },
  section: {
    uses: ["group"],
    run: async (e) => {
      const g = await group(e);
      const ids = groupIds(g.id);
      if (!("sectionId" in ids))
        throw new ScreenRefusal("That is a batch, not a class section.");
      const section = found(
        await getSchoolSection(e.db, e.context, ids.sectionId!),
      );
      return {
        ...pick(section, "className", "name", "academicYearName", "branchName"),
        teachers: await teachersOf(e, g.id),
        students: await ifCan(e, "students.read", () => roster(e, g.id)),
      };
    },
  },
  "section-promote": {
    uses: ["group"],
    run: async (e) => {
      const g = await group(e);
      const ids = groupIds(g.id);
      const options = found(
        "sectionId" in ids
          ? await getPromotionOptions(e.db, e.context, ids.sectionId!)
          : null,
      );
      return {
        from: pick(options.source, "className", "name", "academicYearName"),
        to: list(options.targets, "className", "name", "academicYearName"),
      };
    },
  },
  subjects: {
    run: async (e) =>
      list(
        activeOnly(await listSubjects(e.db, e.context)),
        "name",
        "branchName",
        "programName",
      ),
  },
  subject: {
    record: "subject name",
    run: async (e) => {
      const id = await recordId(e, "subjectId", "subject", async () =>
        activeOnly(await listSubjects(e.db, e.context)).map((s) => ({
          id: s.id,
          label: `${s.name} ${s.programName} ${s.branchName}`,
        })),
      );
      const subject = found(await getSubject(e.db, e.context, id));
      return pick(subject, "name", "branchName", "programName");
    },
  },
  coaching: {
    run: async (e) => ({
      courses: list(
        activeOnly(await listCourses(e.db, e.context)),
        "name",
        "branchName",
        "programName",
      ),
      batches: list(
        activeOnly(await listBatches(e.db, e.context)),
        "name",
        "courseName",
        "capacity",
      ),
    }),
  },
  course: {
    record: "course name",
    run: async (e) => {
      const id = await recordId(e, "courseId", "course", async () =>
        activeOnly(await listCourses(e.db, e.context)).map((c) => ({
          id: c.id,
          label: c.name,
        })),
      );
      const course = found(await getCourse(e.db, e.context, id));
      return {
        ...pick(course, "name", "branchName", "programName"),
        batches: list(
          await listBatches(e.db, e.context, { courseId: course.id }),
          "name",
          "capacity",
        ),
        subjects: list(
          await listCourseSubjects(e.db, e.context, course.id),
          "name",
        ),
      };
    },
  },
  batch: {
    uses: ["group"],
    run: async (e) => {
      const g = await group(e);
      const ids = groupIds(g.id);
      if (!("batchId" in ids))
        throw new ScreenRefusal("That is a class section, not a batch.");
      const batch = found(await getBatch(e.db, e.context, ids.batchId!));
      return {
        ...pick(batch, "name", "courseName", "capacity"),
        seats: pick(
          await getBatchSeats(e.db, e.context, batch.id),
          "capacity",
          "used",
          "free",
        ),
        teachers: await teachersOf(e, g.id),
        students: await ifCan(e, "students.read", () => roster(e, g.id)),
      };
    },
  },

  // ---------------------------------------------------------------- students
  students: {
    uses: ["search"],
    run: async (e) => {
      const scope = await e.scope();
      if (!scope.wide) {
        const q = e.args.search;
        return {
          note: "Only students in this teacher's own classes and batches.",
          ...list(
            scope.students.filter((s) => !q || nameScore(q, s.fullName) > 0),
            "fullName",
            "admissionNumber",
            "groupLabel",
          ),
        };
      }
      const found = await listStudents(e.db, e.context, {
        search: e.args.search,
      });
      return {
        ...list(found.items, "fullName", "admissionNumber", "dateOfBirth"),
        more: found.hasNext,
      };
    },
  },
  "student-new": formOnly("add a student"),
  "student-import": formOnly("import a student list"),
  student: {
    record: "student name",
    contacts: true,
    run: async (e) => {
      const student = await getStudent(e.db, e.context, await studentId(e));
      const enrollments = await listEnrollmentsForStudent(
        e.db,
        e.context,
        student.id,
      );
      return {
        ...pick(student, "fullName", "dateOfBirth", "admissionNumber"),
        enrollments: await Promise.all(
          enrollments.map(async (en) => ({
            ...pick(en, "programName", "branchName", "status", "activatedAt"),
            placements:
              en.academicModel === "school"
                ? list(
                    await listPlacementsForEnrollment(e.db, e.context, en.id),
                    "className",
                    "sectionName",
                    "academicYearName",
                    "current",
                  )
                : list(
                    await listAssignmentsForEnrollment(e.db, e.context, en.id),
                    "courseName",
                    "batchName",
                    "current",
                  ),
          })),
        ),
        guardians: await ifCan(e, "guardians.read", async () =>
          list(
            await listLinksForStudent(e.db, e.context, student.id),
            "guardianName",
            "relationshipType",
            "guardianPhone",
            "isPrimaryContact",
          ),
        ),
      };
    },
  },
  "student-certificates": {
    record: "student name",
    feature: "students.certificates",
    run: async (e) => {
      const d = found(
        await getStudentDocuments(e.db, e.context, await studentId(e)),
      );
      return {
        student: d.student.fullName,
        certificates: list(
          d.certificates,
          "kind",
          "title",
          "serial",
          "issuedOn",
        ),
        idCards: list(
          d.cards,
          "cardNumber",
          "issuedOn",
          "validUntil",
          "status",
        ),
      };
    },
  },
  "learning-history": {
    record: "student name",
    uses: ["dates"],
    feature: "students.history",
    run: async (e) => {
      const id = await studentId(e);
      const h = found(
        await getLearningHistory(e.db, e.context, id, dayRange(e, 60)),
      );
      return {
        student: h.student.fullName,
        ...pick(h, "from", "to"),
        entries: list(
          h.entries,
          "on",
          "kind",
          "subject",
          "title",
          "status",
          "comment",
        ),
      };
    },
  },
  "student-growth": {
    record: "student name",
    feature: "students.growth",
    run: async (e) => {
      const g = found(
        await listStudentSnapshots(e.db, e.context, await studentId(e)),
      );
      return {
        student: g.fullName,
        profiles: list(
          g.snapshots,
          "periodStart",
          "periodEnd",
          "status",
          "rubricName",
        ),
      };
    },
  },
  "growth-snapshot": {
    record: "student name",
    feature: "students.growth",
    run: async (e) => {
      const student = await studentId(e);
      const all = found(await listStudentSnapshots(e.db, e.context, student));
      const id = e.here.snapshotId ?? all.snapshots[0]?.id;
      const { view } = found(
        id ? await getSnapshot(e.db, e.context, id) : null,
      );
      if (view.studentId !== student) throw new ScreenRefusal(NOT_YOURS);
      return {
        ...pick(
          view,
          "fullName",
          "periodStart",
          "periodEnd",
          "status",
          "summary",
        ),
        areas: list(view.dimensions, "name", "level", "note", "enoughEvidence"),
      };
    },
  },
  growth: {
    feature: "students.growth",
    run: async (e) =>
      (await listRubrics(e.db, e.context)).map((r) => ({
        ...pick(r, "name", "stage", "levels"),
        areas: r.dimensions.map((d) => pick(d, "name", "meaning")),
      })),
  },

  // ---------------------------------------------------------------- attendance
  attendance: {
    uses: ["group", "dates"],
    run: async (e) => ({
      myClasses: (await listMyAttendanceGroups(e.db, e.context)).map(
        (g) => g.label,
      ),
      registers: list(
        await sessions(e, 14),
        "groupLabel",
        "sessionDate",
        "sessionLabel",
        "status",
        "counts",
      ),
    }),
  },
  "attendance-register": {
    uses: ["group", "dates"],
    run: async (e) => {
      const ids =
        e.here.sessionId && !e.args.group && !e.args.from
          ? [e.here.sessionId]
          : (await sessions(e, 7, true)).slice(0, 12).map((s) => s.id);
      if (ids.length === 0)
        throw new ScreenRefusal("No register was found for those dates.");
      const out = [];
      for (const id of ids) {
        const sheet = await getAttendanceSheet(e.db, e.context, id);
        // A reviewer of registers who teaches: names only for the classes they teach (ADR-0100).
        if (!sheet || !(await groupInScope(e, sheet.groupKey))) continue;
        const names = (status: string) =>
          sheet.rows.filter((r) => r.status === status).map((r) => r.fullName);
        out.push({
          ...pick(sheet, "groupLabel", "sessionDate", "sessionLabel", "counts"),
          state: sheet.status,
          absent: names("absent"),
          late: names("late"),
          leave: names("leave"),
        });
      }
      return found(out.length ? out : null);
    },
  },

  // ---------------------------------------------------------------- exams
  exams: {
    run: async (e) => ({
      examinations: list(
        await listExaminations(e.db, e.context),
        "name",
        "category",
        "groupLabel",
        "startsOn",
        "endsOn",
      ),
      myPapers: list(
        await listMyPapers(e.db, e.context),
        "examName",
        "subjectName",
        "groupLabel",
        "maxMarks",
        "status",
      ),
      waitingForReview: list(
        await listReviewQueue(e.db, e.context),
        "examName",
        "subjectName",
        "groupLabel",
        "status",
      ),
    }),
  },
  "exam-new": formOnly("set up an examination"),
  exam: {
    record: "examination name",
    run: async (e) => {
      const id = await recordId(e, "examId", "examination", () => exams(e));
      const x = await getExamination(e.db, e.context, id);
      return {
        ...pick(x, "name", "category", "groupLabel", "startsOn", "endsOn"),
        ...pick(x, "gradeScaleName", "passPercent"),
        papers: list(
          x.papers,
          "subjectName",
          "maxMarks",
          "passMarks",
          "heldOn",
        ),
      };
    },
  },
  "exam-results": {
    record: "examination name",
    run: async (e) => {
      await assertWide(e);
      const id = await recordId(e, "examId", "examination", () => exams(e));
      const r = found(await getExamResults(e.db, e.context, id));
      const subject = new Map(r.papers.map((p) => [p.id, p.subjectName]));
      return {
        sheets: r.states,
        students: {
          total: r.rows.length,
          rows: r.rows.map((row) => ({
            ...pick(row, "fullName", "groupLabel"),
            ...pick(row.total, "obtained", "maximum", "percent"),
            marks: Object.entries(row.papers).map(([paper, mark]) => ({
              subject: subject.get(paper),
              mark:
                mark?.state === "marked"
                  ? `${mark.marks} (${mark.grade})`
                  : (mark?.state ?? "not_entered"),
            })),
          })),
        },
      };
    },
  },
  "result-distribution": {
    run: async (e) => {
      const id = e.here.batchId;
      const report = found(
        id ? await getDistributionReport(e.db, e.context, id) : null,
      );
      await assertWide(e);
      return list(
        report.lines,
        "studentName",
        "guardianName",
        "channel",
        "state",
        "skipReason",
      );
    },
  },
  "mark-sheet": {
    record: "examination, subject and class",
    run: async (e) => {
      const id = await recordId(e, "sheetId", "mark sheet", () => papers(e));
      const s = found(await getMarkSheet(e.db, e.context, id));
      await assertGroupInScope(e, s.groupKey);
      return {
        ...pick(s, "examName", "subjectName", "groupLabel", "maxMarks"),
        ...pick(s, "passMarks", "status", "entered"),
        students: {
          total: s.lines.length,
          rows: s.lines.map((l) => pick(l, "fullName", "absent", "marks")),
        },
      };
    },
  },
  "exam-analysis": {
    record: "examination name",
    uses: ["group"],
    run: async (e) => {
      const id = await analysedExam(e);
      const a = found(await getExamAnalysis(e.db, e.context, id));
      const scope = await e.scope();
      const mine = a.groups.filter(
        (g) => scope.wide || scope.groups.some((x) => x.key === g.groupKey),
      );
      const chosen = e.args.group
        ? [
            mine.find(
              (g) =>
                g.groupKey ===
                matchNamed(
                  mine.map((x) => ({ id: x.groupKey, label: x.groupLabel })),
                  e.args.group,
                  "class or batch",
                ).id,
            )!,
          ]
        : mine;
      return {
        examination: a.name,
        groups: await Promise.all(
          chosen.map(async (g) => ({
            ...pick(g, "groupLabel", "studentCount", "summary"),
            subjects: g.subjects.map((s) =>
              pick(
                s,
                "subjectName",
                "maxMarks",
                "averagePercent",
                "highest",
                "lowest",
                "passPercent",
                "absent",
              ),
            ),
            students: list(
              await listAnalysedStudents(e.db, e.context, id, g.groupKey),
              "fullName",
              "percent",
            ),
          })),
        ),
      };
    },
  },
  "student-trend": {
    record: "student name",
    run: async (e) => {
      const t = found(
        await getStudentTrend(e.db, e.context, await enrollmentId(e)),
      );
      return {
        student: t.studentName,
        results: list(
          t.points,
          "examName",
          "category",
          "heldOn",
          "percent",
          "grade",
          "groupAveragePercent",
        ),
      };
    },
  },
  "report-cards": {
    run: async (e) =>
      (await listCardChoices(e.db, e.context)).map((c) => ({
        ...pick(c, "title", "isTerm"),
        groups: c.groups.map((g) => g.label),
      })),
  },
  "report-card-view": {
    record: "report card title",
    uses: ["group"],
    run: async (e) => {
      const choices = await listCardChoices(e.db, e.context);
      const index = matchNamed(
        choices.map((c, i) => ({ id: String(i), label: c.title })),
        e.args.record,
        "report card",
      ).id;
      const card = choices[Number(index)]!;
      const g = matchNamed(
        card.groups.map((x) => ({ id: x.groupKey, label: x.label })),
        e.args.group,
        "class or batch",
      );
      await assertGroupInScope(e, g.id);
      const p = await previewReportCards(e.db, e.context, card.key, g.id);
      return {
        card: p.card.title,
        ...pick(p, "groupLabel", "unpublishedExams"),
        students: list(p.students, "fullName", "status", "complete", "remark"),
      };
    },
  },
  "shared-class-tests": {
    run: async (e) =>
      list(
        await listSharedClassTests(e.db, e.context),
        "examName",
        "subjectName",
        "groupLabel",
        "sharedBy",
        "visible",
        "corrected",
        "withdrawn",
      ),
  },
  "result-publishing": {
    run: async (e) =>
      (await listDistributableExams(e.db, e.context)).map((x) => ({
        ...pick(x, "examName", "branchName", "programName"),
        groups: x.groups.map((g) => g.label),
      })),
  },
  "result-settings": {
    run: async (e) =>
      pick(
        await getResultSettings(e.db, e.context.tenantId),
        "showRanks",
        "autoNotify",
      ),
  },

  // ---------------------------------------------------------------- homework
  homework: {
    run: async (e) =>
      list(
        await listStaffLearningItems(e.db, e.context),
        "title",
        "kind",
        "status",
        "subjectName",
        "dueOn",
        "groups",
      ),
  },
  "homework-new": {
    run: async (e) => ({
      note: "This screen is a blank form to set homework.",
      classes: (await listLearningGroupChoices(e.db, e.context)).map(
        (g) => g.label,
      ),
    }),
  },
  "homework-item": {
    record: "homework title",
    run: async (e) => {
      const id = await recordId(e, "itemId", "homework", () => homework(e));
      const item = found(await getStaffLearningItem(e.db, e.context, id));
      const work = await getWorkSheet(e.db, e.context, item.id);
      return {
        ...pick(
          item,
          "title",
          "kind",
          "body",
          "status",
          "subjectName",
          "dueOn",
        ),
        groups: item.groups,
        students: work
          ? list(
              await ownStudents(e, work),
              "fullName",
              "group",
              "status",
              "note",
              "comment",
              "excusedReason",
            )
          : undefined,
      };
    },
  },
};
