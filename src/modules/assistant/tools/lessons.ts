import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import {
  getLessonCoverage,
  lessonRecordingByTeacher,
  listCoverageChoices,
  listTodayLessons,
} from "@/modules/education/lessons";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { timetableGroupKey } from "@/modules/timetable/timetable";
import {
  part,
  Refusal,
  table,
  type AssistantPart,
  type ToolEnv,
} from "../answer";
import type { CallOf } from "../choice";
import { resolveGroup } from "../resolve";
import { fill } from "../text";
import { dayOf, screenLink } from "./common";

/**
 * Phase 59 (ADR-0064): lesson records through the assistant, with the asker's own access. A reader
 * (`lessons.read`) gets every teacher's periods and how many are recorded; a teacher gets their own periods.
 * Counts and titles only; never a teacher's note.
 */
export async function lessonsToday(
  env: ToolEnv,
  call: CallOf<"lessonsToday">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "lessons.read") && !can(env.context, "lessons.record"))
    throw new AccessDeniedError();
  if (
    !(await isFeatureEnabled(env.db, env.context.tenantId, "education.lessons"))
  )
    throw new Refusal(t.lessonsOff);
  const day = dayOf(env, call.args.day);
  if (can(env.context, "lessons.read")) {
    const rows =
      (await lessonRecordingByTeacher(env.db, env.context, day)) ?? [];
    const missing = rows.reduce((n, r) => n + r.expected - r.recorded, 0);
    return part(call.tool, {
      title: fill(t.lessonsTitle, { day }),
      lines: [
        rows.length === 0
          ? t.lessonsNone
          : fill(t.lessonsLine, {
              missing,
              teachers: rows.filter((r) => r.recorded < r.expected).length,
            }),
      ],
      table: table(
        [t.col.teacher, t.col.periods, t.col.recorded],
        rows.map((r) => [
          r.teacherName,
          String(r.expected),
          String(r.recorded),
        ]),
      ),
      source: screenLink(env, "lessons"),
      facts: { lessonsMissing: missing },
    });
  }
  const mine = await listTodayLessons(env.db, env.context, day);
  return part(call.tool, {
    title: fill(t.lessonsMineTitle, { day }),
    lines: [
      mine.length === 0
        ? t.lessonsNone
        : fill(t.lessonsMineLine, {
            recorded: mine.filter((l) => l.status && l.status !== "draft")
              .length,
            total: mine.length,
          }),
    ],
    table: table(
      [t.col.time, t.col.group, t.col.subject, t.col.status],
      mine.map((l) => [
        `${l.startsAt}–${l.endsAt}`,
        l.groupLabel,
        l.subjectName,
        l.status && l.status !== "draft"
          ? t.lessonRecorded
          : l.status === "draft"
            ? t.lessonDraft
            : {
                text: t.lessonNotRecorded,
                href: `/admin/lessons/new?slot=${l.slotId}`,
              },
      ]),
    ),
    source: screenLink(env, "lessons"),
  });
}

export async function coverageSummary(
  env: ToolEnv,
  call: CallOf<"coverageSummary">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "lessons.read") && !can(env.context, "lessons.record"))
    throw new AccessDeniedError();
  if (
    !(await isFeatureEnabled(env.db, env.context.tenantId, "education.lessons"))
  )
    throw new Refusal(t.lessonsOff);
  const group = await resolveGroup(env, call.args.group);
  const key = timetableGroupKey(
    "batchId" in group
      ? { batchId: group.batchId }
      : { sectionId: group.sectionId },
  );
  const wanted = call.args.subject?.toLowerCase();
  const pairs = (await listCoverageChoices(env.db, env.context)).filter(
    (c) =>
      c.groupKey === key &&
      (!wanted || c.subjectName.toLowerCase().includes(wanted)),
  );
  if (wanted && !pairs.length)
    throw new Refusal(fill(t.subjectNotFound, { name: call.args.subject! }));
  const rows: string[][] = [];
  for (const pair of pairs.slice(0, 12)) {
    const coverage = await getLessonCoverage(
      env.db,
      env.context,
      pair.groupKey,
      pair.subjectId,
    );
    if (!coverage) continue;
    const count = (s: string) =>
      coverage.units.filter((u) => u.state === s).length;
    rows.push([
      coverage.subjectName,
      String(count("taught")),
      String(count("planned")),
      String(count("untouched")),
      String(coverage.concepts.length),
    ]);
  }
  // resolveGroup already checked the group is the asker's to see; no subjects yet is an answer, not a refusal.
  return part(call.tool, {
    title: fill(t.coverageTitle, { group: group.label }),
    lines: rows.length ? [] : [t.syllabusNone],
    table: rows.length
      ? table(
          [
            t.col.subject,
            t.col.taught,
            t.col.planned,
            t.col.untouched,
            t.col.concepts,
          ],
          rows,
        )
      : null,
    source: screenLink(env, "lesson-coverage"),
  });
}
