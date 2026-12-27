import { Card } from "@/components/ui/card";
import { RowLinks } from "@/components/portal/row-links";
import Link from "next/link";
import { ClassChanges, PeriodList } from "@/components/portal/timetable-week";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader
        title={m.homeTitle.replace("{name}", me.fullName)}
        description={m.homeIntro}
      />
      {forms.length ? (
        <Card id="feedback-heading" title={messages.impact.waiting}>
          {forms.map((f) => (
            <Link
              key={f.id}
              href={`/student/feedback/${f.id}`}
              className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
            >
              {messages.impact.feedbackTitle.replace(
                "{title}",
                f.evaluationTitle,
              )}
            </Link>
          ))}
        </Card>
      ) : null}
      <Card id="classes-heading" title={m.enrolled}>
        <ul className="flex flex-col gap-1">
          {me.enrollments
            .filter((e) => e.status === "active")
            .map((e) => (
              <li key={e.enrollmentId}>
                {e.branchName} · {e.programName}
              </li>
            ))}
        </ul>
      </Card>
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
      <nav aria-label={m.more}>
        <RowLinks
          columns
          items={[
            { href: "/student/timetable", title: m.openTimetable },
            { href: "/student/homework", title: m.openHomework },
            { href: "/student/history", title: messages.continuity.ownTitle },
            {
              href: "/student/growth",
              title: messages.growthProfile.familyTitle,
            },
            { href: "/student/practice", title: messages.practice.title },
            { href: "/student/results", title: m.openResults },
          ]}
        />
      </nav>
    </div>
  );
}
