import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { messages } from "@/lib/messages";
import type { UpcomingExam } from "@/modules/student-portal";

const m = messages.studentPortal;

const date = (day: string, weekday = false) =>
  new Intl.DateTimeFormat("en-IN", {
    weekday: weekday ? "short" : undefined,
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

const range = (e: UpcomingExam) =>
  e.from === e.to
    ? date(e.from, true)
    : m.examDates.replace("{from}", date(e.from)).replace("{to}", date(e.to));

const BRIEF = 3;

/** A student's exams still ahead (Phase 98). `brief` is the home page: the nearest few, with their next paper only. */
export function UpcomingExams({
  exams,
  brief = false,
}: {
  exams: UpcomingExam[];
  brief?: boolean;
}) {
  if (exams.length === 0) return null;
  return (
    <Card
      title={m.examsHeading}
      aside={
        brief ? (
          <ButtonLink href="/student/results" variant="secondary">
            {m.examsAll}
          </ButtonLink>
        ) : null
      }
    >
      <ul className="flex flex-col divide-y divide-line">
        {(brief ? exams.slice(0, BRIEF) : exams).map((e, i) => (
          <li key={i} className="flex flex-col gap-1 py-row">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <p className="font-medium">
                {e.name}{" "}
                <span className="font-normal text-ink-muted">
                  · {e.groupName}
                </span>
              </p>
              <p className="num font-medium">{range(e)}</p>
            </div>
            {brief && e.papers[0] ? (
              <p className="text-sm text-ink-muted">
                {m.examsNext
                  .replace("{subject}", e.papers[0].subjectName)
                  .replace("{date}", date(e.papers[0].day, true))}
              </p>
            ) : null}
            {!brief && e.papers.length ? (
              <dl className="num grid gap-x-6 text-sm sm:grid-cols-2">
                {e.papers.map((p, j) => (
                  <div
                    key={j}
                    className="flex justify-between gap-4 border-t border-line py-1.5"
                  >
                    <dt>{p.subjectName}</dt>
                    <dd className="text-ink-muted">{date(p.day, true)}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
