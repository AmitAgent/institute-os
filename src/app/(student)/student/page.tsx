import Link from "next/link";
import { ClassChanges, PeriodList } from "@/components/portal/timetable-week";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  myClassChanges,
  myTimetable,
  weekdayIn,
  whoAmI,
  myOpenFeedbackForms,
} from "@/modules/student-portal";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.studentPortal;

/** The student's home (Phase 47): who they are, their classes and today's periods. */
export default async function StudentHome() {
  const access = await requirePermission("portal.student.access");
  const db = getDb();
  const [me, periods, changes, tenant, forms] = await Promise.all([
    whoAmI(db, access),
    myTimetable(db, access),
    myClassChanges(db, access),
    requireTenant(),
    myOpenFeedbackForms(db, access),
  ]);
  if (!me) return <Alert variant="info">{m.notLinked}</Alert>;
  const today = weekdayIn(tenant.settings.timezone);
  const todays = (periods ?? []).filter((p) => p.weekday === today);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.homeTitle.replace("{name}", me.fullName)}
        </h1>
        <p className="text-slate-700">{m.homeIntro}</p>
      </div>
      {forms.length ? (
        <section
          aria-labelledby="feedback-heading"
          className="flex flex-col gap-2"
        >
          <h2 id="feedback-heading" className="text-lg font-semibold">
            {messages.impact.waiting}
          </h2>
          {forms.map((f) => (
            <Link
              key={f.id}
              href={`/student/feedback/${f.id}`}
              className="inline-flex min-h-11 items-center self-start underline"
            >
              {messages.impact.feedbackTitle.replace(
                "{title}",
                f.evaluationTitle,
              )}
            </Link>
          ))}
        </section>
      ) : null}
      <section
        aria-labelledby="classes-heading"
        className="flex flex-col gap-2"
      >
        <h2 id="classes-heading" className="text-lg font-semibold">
          {m.enrolled}
        </h2>
        <ul className="flex flex-col gap-1">
          {me.enrollments
            .filter((e) => e.status === "active")
            .map((e) => (
              <li key={e.enrollmentId}>
                {e.branchName} · {e.programName}
              </li>
            ))}
        </ul>
      </section>
      <section aria-labelledby="today-heading" className="flex flex-col gap-2">
        <h2 id="today-heading" className="text-lg font-semibold">
          {m.today} · {m.weekdays[today]}
        </h2>
        {todays.length === 0 ? (
          <p>{m.noPeriodsToday}</p>
        ) : (
          <PeriodList periods={todays} />
        )}
      </section>
      <ClassChanges changes={changes ?? []} />
      <nav className="flex flex-wrap gap-4">
        <Link
          href="/student/timetable"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.openTimetable}
        </Link>
        <Link
          href="/student/homework"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.openHomework}
        </Link>
        <Link
          href="/student/history"
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.continuity.ownTitle}
        </Link>
        <Link
          href="/student/growth"
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.growthProfile.familyTitle}
        </Link>
        <Link
          href="/student/practice"
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.practice.title}
        </Link>
        <Link
          href="/student/results"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.openResults}
        </Link>
      </nav>
    </div>
  );
}
