import Link from "next/link";
import { notFound } from "next/navigation";
import { RecordLessonForm } from "@/components/education/lesson-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { shiftDay } from "@/modules/attendance";
import {
  LESSON_BACKDATE_DAYS,
  listMyLessonChoices,
  listTodayLessons,
} from "@/modules/education/lessons";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { institutionToday } from "@/modules/staff";
import { listSyllabusUnitsOf } from "@/modules/education/lessons-units";
import { recordLessonAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.lessons;

/** Record a lesson (Phase 59): from today's period (`?slot=`) or by choosing a class or batch and subject. */
export default async function NewLessonPage({
  searchParams,
}: {
  searchParams: Promise<{ slot?: string }>;
}) {
  const access = await requirePermission("lessons.record");
  const db = getDb();
  if (!(await isFeatureEnabled(db, access.tenantId, "education.lessons")))
    return (
      <div className="flex max-w-xl flex-col gap-4">
        <h1 className="text-2xl font-semibold">{m.newTitle}</h1>
        <Alert variant="info">{m.off}</Alert>
      </div>
    );
  const slotId = (await searchParams).slot;
  const today = await institutionToday(db, access.tenantId);
  const todays = await listTodayLessons(db, access);
  const chosen = slotId ? todays.find((l) => l.slotId === slotId) : undefined;
  if (slotId && !chosen) notFound();
  if (chosen?.recordId) notFound();
  const pairs = chosen ? [] : await listMyLessonChoices(db, access);
  const units = chosen
    ? await listSyllabusUnitsOf(db, access.tenantId, chosen.subjectId)
    : [];
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Link
        href="/admin/lessons"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <h1 className="text-2xl font-semibold">{m.newTitle}</h1>
      <RecordLessonForm
        action={recordLessonAction}
        slot={
          chosen
            ? {
                slotId: chosen.slotId,
                groupKey: chosen.groupKey,
                subjectId: chosen.subjectId,
                label: `${chosen.startsAt}–${chosen.endsAt} · ${chosen.groupLabel} · ${chosen.subjectName}`,
              }
            : null
        }
        pairs={pairs.map((p) => ({
          value: `${p.groupKey}|${p.subjectId}`,
          label: `${p.groupLabel} · ${p.subjectName}`,
        }))}
        units={units.map((u) => ({ value: u.id, label: u.title }))}
        today={today}
        minDay={shiftDay(today, -LESSON_BACKDATE_DAYS)}
      />
    </div>
  );
}
