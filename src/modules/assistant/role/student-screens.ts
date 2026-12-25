import { list, pick } from "./clean";
import { found, dayRange } from "./env";
import { myInterests } from "@/modules/student-portal/experience";
import {
  myOpenFeedbackForms,
  myFeedbackForm,
} from "@/modules/student-portal/feedback";
import { myGrowth } from "@/modules/student-portal/growth";
import { myLearningHistory } from "@/modules/student-portal/history";
import { whoAmI } from "@/modules/student-portal/me";
import {
  myTimetable,
  myClassChanges,
  myLearning,
  myActivities,
  myResults,
} from "@/modules/student-portal/portal";
import {
  myPractice,
  myAttempt,
  myHandedInAttempts,
} from "@/modules/student-portal/practice";
import { mySupport } from "@/modules/student-portal/support";
import type { ScreenEnv, ScreenTool } from "./env";
/**
 * The student portal's screens as read tools (Phase 91, ADR-0100). Every loader starts from the signed-in student
 * (`whoAmI`): no tool takes a student, and `contacts` is never set. A unit test keeps this list complete.
 */
export type StudentScreen = {
  key: string;
  path: string;
  en: string;
  hi: string;
  tool: ScreenTool;
};

const DAYS = [
  "",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

async function timetable(e: ScreenEnv) {
  return {
    week: found(await myTimetable(e.db, e.context)).map((s) => ({
      day: DAYS[s.weekday],
      ...pick(s, "startsAt", "endsAt", "groupName", "subjectName"),
      ...pick(s, "teacherName", "roomName"),
    })),
    changes: list(
      (await myClassChanges(e.db, e.context)) ?? [],
      "day",
      "startsAt",
      "groupName",
      "subjectName",
      "substituteName",
    ),
  };
}

/** Set homework and activities, never an activity's answers. */
export async function myOpenWork(e: Pick<ScreenEnv, "db" | "context">) {
  return {
    homework: list(
      (await myLearning(e.db, e.context)) ?? [],
      "title",
      "kind",
      "body",
      "dueOn",
      "subjectName",
    ),
    activities: ((await myActivities(e.db, e.context)) ?? [])
      .slice(0, 20)
      .map((a) => ({
        ...pick(a, "title", "type", "subjectName", "conceptTitle"),
        questions: (a.content.questions ?? []).map((q) => q.prompt),
      })),
  };
}

export const STUDENT_SCREENS: readonly StudentScreen[] = [
  {
    key: "student-home",
    path: "/student",
    en: "My home",
    hi: "मेरा होम",
    tool: {
      run: async (e) => {
        const me = found(await whoAmI(e.db, e.context));
        return {
          name: me.fullName,
          enrolled: list(me.enrollments, "programName", "branchName", "status"),
          ...(await timetable(e)),
        };
      },
    },
  },
  {
    key: "student-section",
    path: "/student/[section]",
    en: "Other page",
    hi: "दूसरा पेज",
    tool: { run: async () => ({ note: "This page has no records yet." }) },
  },
  {
    key: "student-timetable",
    path: "/student/timetable",
    en: "My timetable",
    hi: "मेरी समय-सारणी",
    tool: { run: timetable },
  },
  {
    key: "student-homework",
    path: "/student/homework",
    en: "My homework and activities",
    hi: "मेरा होमवर्क और गतिविधियाँ",
    tool: {
      run: async (e) => {
        found(await whoAmI(e.db, e.context));
        return myOpenWork(e);
      },
    },
  },
  {
    key: "student-results",
    path: "/student/results",
    en: "My results",
    hi: "मेरे परिणाम",
    tool: {
      run: async (e) =>
        found(await myResults(e.db, e.context)).enrollments.map((x) => ({
          program: x.programName,
          results: x.results.map((r) => ({
            ...pick(r, "examName", "category", "groupLabel", "publishedAt"),
            ...pick(r, "totalObtained", "totalMax", "percent", "grade"),
            ...pick(r, "passed", "rank", "corrected"),
            subjects: list(
              r.subjects,
              "subjectName",
              "marks",
              "maxMarks",
              "grade",
              "absent",
            ),
          })),
          reportCards: x.reportCards.map((c) => c.title),
        })),
    },
  },
  {
    key: "student-history",
    path: "/student/history",
    en: "My learning history",
    hi: "मेरा सीखने का इतिहास",
    tool: {
      uses: ["dates"],
      run: async (e) => {
        const h = found(
          await myLearningHistory(e.db, e.context, dayRange(e, 60)),
        );
        return {
          ...pick(h, "from", "to"),
          entries: list(
            h.entries,
            "on",
            "kind",
            "subject",
            "title",
            "status",
            "note",
            "comment",
          ),
        };
      },
    },
  },
  {
    key: "student-growth",
    path: "/student/growth",
    en: "My growth",
    hi: "मेरी प्रगति",
    tool: {
      run: async (e) =>
        found(await myGrowth(e.db, e.context)).map((g) => ({
          ...pick(g, "periodStart", "periodEnd", "summary"),
          areas: list(g.dimensions, "name", "level", "note"),
        })),
    },
  },
  {
    key: "student-practice",
    path: "/student/practice",
    en: "My practice",
    hi: "मेरा अभ्यास",
    tool: {
      run: async (e) => ({
        practice: list(
          found(await myPractice(e.db, e.context)).items,
          "title",
          "subjectName",
          "conceptTitle",
          "questionCount",
          "submittedCount",
          "lastSubmittedAt",
        ),
        suggested: list(
          await mySupport(e.db, e.context),
          "conceptTitle",
          "activityTitle",
        ),
        interests: (await myInterests(e.db, e.context))?.interests.map(
          (i) => i.interest,
        ),
      }),
    },
  },
  {
    key: "student-practice-attempt",
    path: "/student/practice/[attemptId]",
    en: "One practice attempt (open on the page)",
    hi: "एक अभ्यास",
    tool: {
      run: async (e) => {
        const a = found(
          e.here.attemptId
            ? await myAttempt(e.db, e.context, e.here.attemptId)
            : null,
        );
        // The expected answers are left out on purpose, before and after handing in: hints, not answers.
        return {
          ...pick(a, "title", "status", "counts", "teacherComment"),
          questions: list(
            a.questions,
            "prompt",
            "options",
            "response",
            "hint",
            "outcome",
          ),
        };
      },
    },
  },
  {
    key: "student-practice-activity",
    path: "/student/practice/activity/[activityId]",
    en: "What I handed in for one practice (open on the page)",
    hi: "मेरे जमा किए अभ्यास",
    tool: {
      run: async (e) =>
        list(
          found(
            e.here.activityId
              ? await myHandedInAttempts(e.db, e.context, e.here.activityId)
              : null,
          ),
          "submittedAt",
          "source",
        ),
    },
  },
  {
    key: "student-feedback",
    path: "/student/feedback/[formId]",
    en: "Feedback forms for me",
    hi: "मेरे फ़ीडबैक फ़ॉर्म",
    tool: {
      run: async (e) => {
        const forms = e.here.formId
          ? [found(await myFeedbackForm(e.db, e.context, e.here.formId))]
          : await myOpenFeedbackForms(e.db, e.context);
        return list(forms, "evaluationTitle", "questions", "answered");
      },
    },
  },
];
