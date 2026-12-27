import { StatTile } from "@/components/ui/stat-tile";
import {
  GraduationCap,
  History,
  NotebookPen,
  Sprout,
  Target,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { RowLinks } from "@/components/portal/row-links";
import Link from "next/link";
import { UpcomingExams } from "@/components/portal/upcoming-exams";
import { ClassChanges, NowNextCard } from "@/components/portal/timetable-week";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { requirePermission } from "@/modules/identity-access/context";
import {
  myAttendance,
  myClassChanges,
  myTimetable,
  myUpcomingExams,
  clockIn,
  homeworkDue,
  myLearning,
  nowAndNext,
  weekdayIn,
  whoAmI,
  myOpenFeedbackForms,
} from "@/modules/student-portal";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.studentPortal;

const dayMonth = (day: string) =>
  new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

/** The student's home (Phase 47): their classes, the period now and next, and homework due (Phase 94). */
export default async function StudentHome() {
  const access = await requirePermission("portal.student.access");
  const db = getDb();
  const [me, periods, changes, tenant, forms, learning, exams, attendance] =
    await Promise.all([
      whoAmI(db, access),
      myTimetable(db, access),
      myClassChanges(db, access),
      requireTenant(),
      myOpenFeedbackForms(db, access),
      myLearning(db, access),
      myUpcomingExams(db, access),
      myAttendance(db, access),
    ]);
  if (!me) return <Alert variant="info">{m.notLinked}</Alert>;
  const zone = tenant.settings.timezone;
  const at = new Date();
  const clock = clockIn(zone, at);
  const due = homeworkDue(learning ?? [], clock.day);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title={m.homeTitle.replace("{name}", me.fullName)}
        description={m.homeIntro}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_14rem]">
        <NowNextCard
          title={`${m.today} · ${m.weekdays[weekdayIn(zone, at)]}`}
          value={nowAndNext(periods ?? [], changes ?? [], clock)}
        />
        <dl className="grid gap-4">
          <StatTile
            label={m.homeworkDue}
            value={due.count}
            note={
              due.nextOn
                ? m.homeworkNext.replace("{date}", dayMonth(due.nextOn))
                : null
            }
          />
          {attendance?.enrollments.map((a, i, all) => (
            <StatTile
              key={i}
              label={
                all.length > 1
                  ? m.attendanceOf.replace("{program}", a.programName)
                  : m.attendance
              }
              value={`${a.percent}%`}
              note={fill(m.attendanceNote, { days: attendance.days })}
            />
          ))}
        </dl>
      </div>
      <UpcomingExams exams={exams ?? []} brief />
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
      <ClassChanges changes={changes ?? []} />
      <nav aria-label={m.more}>
        <RowLinks
          columns
          items={[
            {
              href: "/student/homework",
              icon: NotebookPen,
              title: m.openHomework,
            },
            {
              href: "/student/history",
              icon: History,
              title: messages.continuity.ownTitle,
            },
            {
              href: "/student/growth",
              icon: Sprout,
              title: messages.growthProfile.familyTitle,
            },
            {
              href: "/student/practice",
              icon: Target,
              title: messages.practice.title,
            },
            {
              href: "/student/results",
              icon: GraduationCap,
              title: m.openResults,
            },
          ]}
        />
      </nav>
    </div>
  );
}
