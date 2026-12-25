import { pick, list } from "./clean";
import {
  type ScreenEnv,
  type ScreenTool,
  formOnly,
  matchNamed,
  recordId,
  found,
  ifCan,
  assertStudentInScope,
  assertGroupInScope,
  ownStudents,
  enrollmentId,
  group,
  monthOf,
  ScreenRefusal,
  NOT_YOURS,
} from "./env";
import {
  listActivities,
  getActivity,
  listAgeBands,
  previewActivity,
  listGroupBands,
  listTemplates,
} from "@/modules/education/activities";
import {
  getConcept,
  listReferences,
  listConcepts,
  getReference,
} from "@/modules/education/curriculum";
import { getExperiencePage } from "@/modules/education/experience";
import {
  listEvaluations,
  getEvaluation,
  feedbackFormFor,
  getReport,
  openFormsFor,
} from "@/modules/education/impact";
import {
  listInsightChoices,
  listDueRetentionChecks,
  getConceptInsight,
  loadInsightSettings,
  getStudentConcepts,
} from "@/modules/education/insights";
import {
  listInterventions,
  getIntervention,
  meetingTalkingPoints,
  getHomeTips,
} from "@/modules/education/interventions";
import {
  listTodayLessons,
  listLessonHistory,
  getLessonRecord,
  listCoverageChoices,
  getLessonCoverage,
  listMyLessonChoices,
} from "@/modules/education/lessons";
import {
  listParentUpdates,
  getParentUpdate,
  parentUpdateReview,
  getTypeSettings,
} from "@/modules/education/parent-updates";
import {
  listEntryChoices,
  getEntrySheet,
  getPracticeSettings,
} from "@/modules/education/practice";
import {
  listSupportPaths,
  getSupportPath,
  listSuggestions,
} from "@/modules/education/support";
import { listSharedLibrary } from "@/modules/growth/sharing";
import { can } from "@/modules/identity-access/policy";
import { listPtmDays, getPtmDay } from "@/modules/meetings/days";
import {
  listFlags,
  getFlag,
  getThresholds,
} from "@/modules/students/early-warning";
import { getGroupProgress, listSyllabi } from "@/modules/timetable/syllabus";
import {
  listMyWeek,
  listTimetableGroups,
  getGroupTimetable,
  parseTimetableGroupKey,
} from "@/modules/timetable/timetable";
/** Timetable, lessons, concepts, practice, insights and family-facing teaching screens (Phase 91, ADR-0100). */
const LESSON_GATE = (e: ScreenEnv) => {
  if (!can(e.context, "lessons.record") && !can(e.context, "lessons.read"))
    throw new ScreenRefusal(NOT_YOURS);
};

const concepts = async (e: ScreenEnv) =>
  (
    await listConcepts(
      e.db,
      e.context,
      isShort(e.args.record) ? {} : { q: e.args.record },
    )
  ).map((c) => ({ id: c.id, label: `${c.title} ${c.subjectName}` }));
const isShort = (s: string | undefined) => !s || s.length < 3;

const conceptId = (e: ScreenEnv) =>
  recordId(e, "conceptId", "concept", () => concepts(e));

/** A concept taught to one group: the page's own pair, or by name among what the person may review. */
async function insightPair(e: ScreenEnv) {
  const choices = await listInsightChoices(e.db, e.context);
  const wanted = e.args.group ? (await group(e)).id : e.here.groupKey;
  const open = choices.filter((c) => !wanted || c.groupKey === wanted);
  const pair = matchNamed(
    open.map((c, i) => ({
      id: String(i),
      label: `${c.conceptTitle} (${c.groupLabel})`,
    })),
    e.args.record ??
      open.find((c) => c.conceptId === e.here.conceptId)?.conceptTitle,
    "concept taught",
  );
  const chosen = open[Number(pair.id)]!;
  await assertGroupInScope(e, chosen.groupKey);
  return chosen;
}

async function coveragePair(e: ScreenEnv) {
  const choices = await listCoverageChoices(e.db, e.context);
  if (!e.args.group && !e.args.record && e.here.groupKey && e.here.subjectId)
    return { groupKey: e.here.groupKey, subjectId: e.here.subjectId };
  const wanted = e.args.group ? (await group(e)).id : null;
  const open = choices.filter((c) => !wanted || c.groupKey === wanted);
  const pair = matchNamed(
    open.map((c, i) => ({
      id: String(i),
      label: wanted ? c.subjectName : `${c.groupLabel} ${c.subjectName}`,
    })),
    e.args.record,
    "class and subject",
  );
  return open[Number(pair.id)]!;
}

const activities = async (e: ScreenEnv) =>
  (await listActivities(e.db, e.context, {})).map((a) => ({
    id: a.id,
    label: a.title,
  }));

const interventions = async (e: ScreenEnv) =>
  (await listInterventions(e.db, e.context, { status: "all" })).map((i) => ({
    id: i.id,
    label: `${i.conceptTitle} ${i.groupLabel}`,
  }));

const WEEKDAYS = [
  "",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const slot = (s: {
  weekday: number;
  startsAt: string;
  endsAt: string;
  groupLabel: string;
  subjectName: string | null;
  staffName: string | null;
  classroomName: string | null;
}) => ({
  day: WEEKDAYS[s.weekday] ?? String(s.weekday),
  ...pick(
    s,
    "startsAt",
    "endsAt",
    "groupLabel",
    "subjectName",
    "staffName",
    "classroomName",
  ),
});

export const LEARNING_TOOLS: Record<string, ScreenTool> = {
  // ---------------------------------------------------------------- timetable and syllabus
  timetable: {
    run: async (e) => ({
      myWeek: (await listMyWeek(e.db, e.context)).map(slot),
      groups: (await listTimetableGroups(e.db, e.context)).map((g) => g.label),
    }),
  },
  "group-timetable": {
    uses: ["group"],
    run: async (e) => {
      const key = parseTimetableGroupKey((await group(e)).id);
      const t = found(key && (await getGroupTimetable(e.db, e.context, key)));
      return {
        group: t.groupLabel,
        slots: t.slots.map((s) => ({ ...slot(s), status: s.status })),
      };
    },
  },
  "syllabus-progress": {
    uses: ["group"],
    run: async (e) => {
      const key = parseTimetableGroupKey((await group(e)).id);
      const p = found(key && (await getGroupProgress(e.db, e.context, key)));
      return {
        group: p.groupLabel,
        subjects: p.subjects.map((s) => ({
          ...pick(s, "subjectName", "completed", "total"),
          units: list(s.units, "title", "status", "note", "completedOn"),
        })),
      };
    },
  },
  syllabus: {
    run: async (e) =>
      (await listSyllabi(e.db, e.context)).map((s) => ({
        subject: s.subjectName,
        units: s.units.map((u) => u.title),
      })),
  },

  // ---------------------------------------------------------------- lessons
  lessons: {
    uses: ["search"],
    feature: "education.lessons",
    run: async (e) => {
      LESSON_GATE(e);
      return {
        today: await ifCan(e, "lessons.record", async () =>
          list(
            await listTodayLessons(e.db, e.context),
            "startsAt",
            "endsAt",
            "groupLabel",
            "subjectName",
            "covering",
            "status",
          ),
        ),
        history: list(
          await listLessonHistory(e.db, e.context, { q: e.args.search }),
          "taughtOn",
          "groupLabel",
          "subjectName",
          "teacherName",
          "status",
          "summary",
          "concepts",
        ),
      };
    },
  },
  "lesson-new": {
    feature: "education.lessons",
    run: async (e) => ({
      note: "This screen is a blank form to record a lesson.",
      choices: list(
        await listMyLessonChoices(e.db, e.context),
        "groupLabel",
        "subjectName",
      ),
    }),
  },
  "lesson-detail": {
    record: "class, subject or date of the lesson",
    feature: "education.lessons",
    run: async (e) => {
      LESSON_GATE(e);
      const id = await recordId(e, "recordId", "lesson", async () =>
        (await listLessonHistory(e.db, e.context, {})).map((l) => ({
          id: l.id,
          label: `${l.groupLabel} ${l.subjectName} ${l.taughtOn}`,
        })),
      );
      const l = found(await getLessonRecord(e.db, e.context, id));
      return {
        ...pick(l, "groupLabel", "subjectName", "teacherName", "taughtOn"),
        ...pick(l, "unitTitle", "note", "status", "reviewNote"),
        concepts: list(l.concepts, "title", "description"),
      };
    },
  },
  "lesson-coverage": {
    feature: "education.lessons",
    run: async (e) => {
      LESSON_GATE(e);
      return list(
        await listCoverageChoices(e.db, e.context),
        "groupLabel",
        "subjectName",
      );
    },
  },
  "lesson-coverage-detail": {
    record: "subject name",
    uses: ["group"],
    feature: "education.lessons",
    run: async (e) => {
      LESSON_GATE(e);
      const pair = await coveragePair(e);
      const c = found(
        await getLessonCoverage(e.db, e.context, pair.groupKey, pair.subjectId),
      );
      return {
        ...pick(c, "groupLabel", "subjectName", "unplanned"),
        units: list(c.units, "title", "progress", "state", "taughtOn"),
        concepts: list(c.concepts, "title", "lastTaughtOn", "times"),
      };
    },
  },

  // ---------------------------------------------------------------- concepts and references
  concepts: {
    uses: ["search"],
    feature: "education.concepts",
    run: async (e) =>
      list(
        await listConcepts(e.db, e.context, { q: e.args.search }),
        "title",
        "subjectName",
        "objectives",
        "lastTaughtOn",
      ),
  },
  "concept-detail": {
    record: "concept title",
    feature: "education.concepts",
    run: async (e) => {
      const c = found(await getConcept(e.db, e.context, await conceptId(e)));
      return {
        ...pick(c, "title", "description", "subjectName"),
        objectives: list(c.objectives, "statement", "status"),
        prerequisites: list(
          c.prerequisites,
          "title",
          "subjectName",
          "relation",
        ),
      };
    },
  },
  references: {
    uses: ["search"],
    feature: "education.concepts",
    run: async (e) =>
      list(
        await listReferences(e.db, e.context, { q: e.args.search }),
        "title",
        "kind",
        "subjectName",
        "board",
        "edition",
        "pages",
        "status",
      ),
  },
  "reference-detail": {
    record: "reference title",
    feature: "education.concepts",
    run: async (e) => {
      const id = await recordId(e, "referenceId", "reference", async () =>
        (await listReferences(e.db, e.context, {})).map((r) => ({
          id: r.id,
          label: r.title,
        })),
      );
      const r = found(await getReference(e.db, e.context, id));
      return {
        ...pick(r, "title", "kind", "subjectName", "board", "edition", "pages"),
        ...pick(r, "excerpt", "note", "status"),
        concepts: r.concepts.map((c) => c.title),
      };
    },
  },
  library: {
    uses: ["search"],
    feature: "education.sharing",
    run: async (e) =>
      list(
        await listSharedLibrary(e.db, e.context, { q: e.args.search }),
        "title",
        "kind",
        "board",
        "subjectName",
        "excerpt",
      ),
  },

  // ---------------------------------------------------------------- activities and practice
  activities: {
    feature: "education.activities",
    run: async (e) =>
      list(
        await listActivities(e.db, e.context, {}),
        "title",
        "type",
        "status",
        "conceptTitle",
        "bandName",
        "groups",
      ),
  },
  "activity-new": {
    feature: "education.activities",
    run: async (e) => ({
      note: "This screen is a blank form to make an activity.",
      templates: list(await listTemplates(e.db, e.context), "name", "type"),
    }),
  },
  "activity-detail": {
    record: "activity title",
    feature: "education.activities",
    run: async (e) => {
      const id = await recordId(e, "activityId", "activity", () =>
        activities(e),
      );
      const a = found(await getActivity(e.db, e.context, id));
      return {
        ...pick(a, "title", "type", "status", "conceptTitle", "subjectName"),
        ...pick(a, "bandName", "body", "offlineAlternative"),
        groups: a.groups.map((g) => g.label),
        questions: list(
          a.content.questions ?? [],
          "prompt",
          "options",
          "answer",
        ),
      };
    },
  },
  "activity-preview": {
    record: "activity title",
    feature: "education.activities",
    run: async (e) => {
      const id = await recordId(e, "activityId", "activity", () =>
        activities(e),
      );
      const a = found(await getActivity(e.db, e.context, id));
      const p = found(await previewActivity(e.db, e.context, id, a.bandId));
      return pick(p, "title", "type", "text", "bandName");
    },
  },
  "age-bands": {
    feature: "education.activities",
    run: async (e) => ({
      bands: list(
        await listAgeBands(e.db, e.context.tenantId),
        "name",
        "minAge",
        "maxAge",
        "questionTypes",
      ),
      groups: list(await listGroupBands(e.db, e.context), "label"),
    }),
  },
  practice: {
    feature: "education.practice",
    run: async (e) =>
      (await listEntryChoices(e.db, e.context)).map((c) => ({
        ...pick(c, "title", "type", "subjectName"),
        groups: c.groups.map((g) => g.label),
      })),
  },
  "practice-entry": {
    record: "activity title",
    uses: ["group"],
    feature: "education.practice",
    run: async (e) => {
      const choices = await listEntryChoices(e.db, e.context);
      const id = await recordId(e, "activityId", "activity", async () =>
        choices.map((c) => ({ id: c.activityId, label: c.title })),
      );
      const g = matchNamed(
        (choices.find((c) => c.activityId === id)?.groups ?? []).map((x) => ({
          id: x.key,
          label: x.label,
        })),
        e.args.group,
        "class or batch",
      );
      await assertGroupInScope(e, g.id);
      const s = found(await getEntrySheet(e.db, e.context, id, g.id));
      return {
        ...pick(s, "title", "type", "groupLabel"),
        questions: list(s.questions, "prompt", "options"),
        students: list(s.students, "fullName", "handedIn", "lastAt"),
      };
    },
  },
  "practice-settings": {
    feature: "education.practice",
    run: async (e) =>
      pick(await getPracticeSettings(e.db, e.context), "retentionMonths"),
  },

  // ---------------------------------------------------------------- insights
  insights: {
    feature: "education.insights",
    run: async (e) => ({
      concepts: list(
        await listInsightChoices(e.db, e.context),
        "groupLabel",
        "conceptTitle",
        "subjectName",
        "lastTaughtOn",
        "evidence",
        "checksDue",
      ),
      checksDue: list(
        await listDueRetentionChecks(e.db, e.context),
        "groupLabel",
        "conceptTitle",
        "dueOn",
      ),
    }),
  },
  "insight-concept": {
    record: "concept title",
    uses: ["group"],
    feature: "education.insights",
    run: async (e) => {
      const { groupKey, conceptId: concept } = await insightPair(e);
      const i = found(
        await getConceptInsight(e.db, e.context, groupKey, concept),
      );
      return {
        concept: i.scope.concept.title,
        group: i.scope.groupLabel,
        ...pick(i, "totalEvidence", "enoughEvidence"),
        mayNeedHelp: i.mayNeedHelp.map((c) => c.fullName),
        students: i.children.map((c) => ({
          fullName: c.fullName,
          state: c.judgement.state,
          counts: c.counts,
        })),
        mistakes: i.mistakes.map((x) => ({
          ...pick(x, "activityTitle", "prompt", "answer"),
          students: x.children,
        })),
        nextSteps: list(
          i.recommendations,
          "action",
          "text",
          "status",
          "childName",
        ),
        checks: list(i.retentionChecks, "dueOn", "status"),
      };
    },
  },
  "insight-experience": {
    record: "concept title",
    uses: ["group"],
    feature: "education.experience",
    run: async (e) => {
      const { groupKey, conceptId: concept } = await insightPair(e);
      const x = found(
        await getExperiencePage(e.db, e.context, groupKey, concept),
      );
      const name = new Map(x.roster.map((r) => [r.enrollmentId, r.fullName]));
      return {
        ...pick(x, "groupLabel", "conceptTitle"),
        activities: list(x.activities, "title", "type", "chosen"),
        tasks: x.tasks.map((t) => ({
          ...pick(t, "title", "kind", "instructions"),
          results: t.results.map((r) => ({
            student: name.get(r.enrollmentId),
            ...pick(r, "status", "comment"),
          })),
        })),
      };
    },
  },
  "insight-student": {
    record: "student name",
    feature: "education.insights",
    run: async (e) => {
      const s = found(
        await getStudentConcepts(e.db, e.context, await enrollmentId(e)),
      );
      return {
        student: s.fullName,
        concepts: s.concepts.map((c) => ({
          ...pick(c, "conceptTitle", "subjectName", "counts"),
          state: c.judgement.state,
        })),
        observations: list(
          s.observations,
          "observedOn",
          "note",
          "conceptTitle",
          "writtenByName",
        ),
        attendance: s.context.attendance,
        results: list(s.context.results, "exam", "percent"),
      };
    },
  },
  "insight-settings": {
    feature: "education.insights",
    run: async (e) =>
      pick(
        await loadInsightSettings(e.db, e.context.tenantId),
        "minEvidence",
        "retentionCheckDays",
      ),
  },

  // ---------------------------------------------------------------- interventions and support
  interventions: {
    feature: "education.interventions",
    run: async (e) =>
      list(
        await listInterventions(e.db, e.context, { status: "all" }),
        "conceptTitle",
        "groupLabel",
        "action",
        "status",
        "plannedOn",
        "followUpOn",
        "overdue",
        "children",
      ),
  },
  "intervention-new": formOnly("plan an intervention for a concept"),
  intervention: {
    record: "concept title",
    feature: "education.interventions",
    run: async (e) => {
      const id = await recordId(e, "interventionId", "intervention", () =>
        interventions(e),
      );
      const i = found(await getIntervention(e.db, e.context, id));
      await assertGroupInScope(e, i.scope.groupKey);
      return {
        concept: i.scope.concept.title,
        group: i.scope.groupLabel,
        ...pick(i, "action", "plan", "status", "plannedOn", "doneOn"),
        ...pick(i, "outcomeNote", "followUpOn", "followUpNote", "overdue"),
        students: i.wholeGroup
          ? "whole group"
          : i.children.map((c) => c.fullName),
      };
    },
  },
  "intervention-tips": {
    record: "concept title",
    feature: "education.interventions",
    run: async (e) => {
      const t = found(await getHomeTips(e.db, e.context, await conceptId(e)));
      return pick(t, "conceptTitle", "subjectName", "tips");
    },
  },
  "intervention-talking-points": {
    feature: "education.interventions",
    run: async (e) => {
      // Reached from one booking on a meeting day: there is no list of its own to choose from.
      const t = found(
        e.here.bookingId
          ? await meetingTalkingPoints(e.db, e.context, e.here.bookingId)
          : null,
      );
      const scope = await e.scope();
      if (
        !scope.wide &&
        !scope.students.some((s) => s.fullName === t.studentName)
      )
        throw new ScreenRefusal(NOT_YOURS);
      return pick(
        t,
        "studentName",
        "heldOn",
        "needsHelp",
        "strengths",
        "steps",
        "interventions",
        "observations",
      );
    },
  },
  "support-paths": {
    feature: "education.support",
    run: async (e) =>
      list(
        await listSupportPaths(e.db, e.context),
        "conceptTitle",
        "status",
        "steps",
      ),
  },
  "support-path": {
    record: "concept title",
    feature: "education.support",
    run: async (e) => {
      const id = await recordId(e, "pathId", "support path", async () =>
        (await listSupportPaths(e.db, e.context)).map((p) => ({
          id: p.id,
          label: p.conceptTitle,
        })),
      );
      const p = found(await getSupportPath(e.db, e.context, id));
      return {
        ...pick(p, "conceptTitle", "status"),
        steps: list(p.steps, "position", "kind", "activityTitle", "guidance"),
      };
    },
  },
  "support-suggestions": {
    record: "concept title",
    uses: ["group"],
    feature: "education.support",
    run: async (e) => {
      const { groupKey, conceptId: concept } = await insightPair(e);
      const s = found(
        await listSuggestions(e.db, e.context, {
          groupKey,
          conceptId: concept,
        }),
      );
      return {
        ...pick(s, "conceptTitle", "groupLabel"),
        suggestions: list(
          s.suggestions,
          "fullName",
          "direction",
          "reasoning",
          "status",
          "teacherNote",
          "outcome",
        ),
      };
    },
  },
  "early-warning": {
    feature: "students.early_warning",
    run: async (e) =>
      list(
        await ownStudents(e, found(await listFlags(e.db, e.context, {}))),
        "studentName",
        "kind",
        "evidence",
        "raisedOn",
        "status",
      ),
  },
  "early-warning-flag": {
    record: "student name",
    feature: "students.early_warning",
    run: async (e) => {
      const id = await recordId(e, "flagId", "early warning", async () =>
        (await ownStudents(e, found(await listFlags(e.db, e.context, {})))).map(
          (f) => ({ id: f.id, label: f.studentName }),
        ),
      );
      const f = found(await getFlag(e.db, e.context, id));
      await assertStudentInScope(e, f.studentId);
      return pick(
        f,
        "studentName",
        "kind",
        "evidence",
        "raisedOn",
        "status",
        "reviewNote",
      );
    },
  },
  "early-warning-settings": {
    feature: "students.early_warning",
    run: async (e) => found(await getThresholds(e.db, e.context)),
  },

  // ---------------------------------------------------------------- notes to families, meetings, impact
  "parent-updates": {
    feature: "education.parent_updates",
    run: async (e) =>
      list(
        await ownStudents(
          e,
          found(await listParentUpdates(e.db, e.context, undefined)),
        ),
        "studentName",
        "type",
        "status",
        "body",
        "createdAt",
      ),
  },
  "parent-update-new": formOnly("write an update to a student's family"),
  "parent-update": {
    record: "student name",
    feature: "education.parent_updates",
    run: async (e) => {
      const id = await recordId(e, "updateId", "parent update", async () =>
        (
          await ownStudents(
            e,
            found(await listParentUpdates(e.db, e.context, undefined)),
          )
        ).map((u) => ({
          id: u.id,
          label: `${u.studentName} ${u.createdAt.toISOString().slice(0, 10)}`,
        })),
      );
      const u = found(await getParentUpdate(e.db, e.context, id));
      await assertStudentInScope(e, u.studentId);
      return {
        ...pick(u, "studentName", "type", "status", "body", "howToHelp"),
        sent: list(u.records, "guardianName", "channel", "status", "delivery"),
      };
    },
  },
  "parent-update-settings": {
    feature: "education.parent_updates",
    run: async (e) =>
      list(
        found(await getTypeSettings(e.db, e.context)),
        "type",
        "enabled",
        "minDaysBetween",
        "language",
      ),
  },
  "parent-update-review": {
    uses: ["month"],
    feature: "education.parent_updates",
    run: async (e) => {
      const r = found(await parentUpdateReview(e.db, e.context, monthOf(e)));
      return pick(r, "month", "types", "guardians", "mostToOneGuardian");
    },
  },
  meetings: {
    run: async (e) =>
      list(
        await listPtmDays(e.db, e.context),
        "title",
        "heldOn",
        "branchName",
        "slotMinutes",
        "status",
        "teachers",
        "booked",
        "sitting",
      ),
  },
  "meeting-day": {
    record: "meeting title or date",
    run: async (e) => {
      const id = await recordId(e, "dayId", "meeting day", async () =>
        (await listPtmDays(e.db, e.context)).map((d) => ({
          id: d.id,
          label: `${d.title} ${d.heldOn}`,
        })),
      );
      const d = found(await getPtmDay(e.db, e.context, id));
      return {
        ...pick(d, "title", "heldOn", "branchName", "status", "note"),
        sittings: await Promise.all(
          d.sittings.map(async (s) => {
            const booked = s.slots.flatMap((x) =>
              x.booking ? [{ time: x.time, ...x.booking }] : [],
            );
            // Families who booked this person, and their own students; not a colleague's meetings.
            const shown = s.mine ? booked : await ownStudents(e, booked);
            return {
              ...pick(s, "teacherName", "startsAt", "endsAt", "room"),
              freeSlots: s.slots.length - booked.length,
              booked: list(shown, "time", "studentName", "status"),
            };
          }),
        ),
      };
    },
  },
  impact: {
    feature: "education.impact",
    run: async (e) =>
      list(
        await listEvaluations(e.db, e.context),
        "title",
        "design",
        "status",
        "followUpTo",
        "measurements",
      ),
  },
  "impact-new": formOnly("plan an evaluation"),
  "impact-evaluation": {
    record: "evaluation title",
    feature: "education.impact",
    run: async (e) => {
      const id = await recordId(e, "evaluationId", "evaluation", async () =>
        (await listEvaluations(e.db, e.context)).map((x) => ({
          id: x.id,
          label: x.title,
        })),
      );
      const x = found(await getEvaluation(e.db, e.context, id));
      return {
        ...pick(x, "title", "question", "design", "status"),
        ...pick(x, "baselineFrom", "baselineTo", "followUpFrom", "followUpTo"),
        measurements: list(
          x.measurements,
          "measure",
          "phase",
          "arm",
          "value",
          "sampleSize",
          "missingReason",
        ),
        forms: list(x.forms, "audience", "phase", "status", "responses"),
      };
    },
  },
  "impact-report": {
    feature: "education.impact",
    run: async (e) => {
      const r = found(
        e.here.reportId
          ? await getReport(e.db, e.context, e.here.reportId)
          : null,
      );
      return {
        ...pick(r.numbers.evaluation, "title", "question", "design"),
        measures: r.numbers.measures,
        ...pick(r, "status", "improved", "notImproved", "uncertain", "limits"),
        plan: list(r.plan, "title", "ownerName", "dueOn", "status", "overdue"),
      };
    },
  },
  "impact-feedback": {
    feature: "education.impact",
    run: async (e) => {
      const forms = e.here.formId
        ? [
            found(
              await feedbackFormFor(e.db, e.context, e.here.formId, "teacher"),
            ),
          ]
        : await openFormsFor(e.db, e.context, "teacher");
      return list(forms, "evaluationTitle", "questions", "answered");
    },
  },
};
