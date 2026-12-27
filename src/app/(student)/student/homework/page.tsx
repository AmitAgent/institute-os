import { cn } from "@/lib/cn";
import { cardClass } from "@/components/ui/card";
import { ActivityContentView } from "@/components/education/activity-view";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myActivities, myLearning } from "@/modules/student-portal";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.studentPortal;
const p = messages.parentPortal;

/**
 * Homework, resources and published live-class notes and quizzes for the student's own groups (Phase 47), and
 * published learning activities without answers (Phase 61).
 */
export default async function StudentHomeworkPage() {
  const access = await requirePermission("portal.student.access");
  const [items, activities, tenant] = await Promise.all([
    myLearning(getDb(), access),
    myActivities(getDb(), access),
    requireTenant(),
  ]);
  const zone = tenant.settings.timezone;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.homeworkTitle} description={m.homeworkIntro} />
      {items === null ? (
        <Alert variant="info">{m.notLinked}</Alert>
      ) : items.length === 0 ? (
        <EmptyState title={m.homeworkNone} />
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id}>
              <article className={cn(cardClass, "flex flex-col gap-2")}>
                <h2 className="text-wrap-name text-lg font-semibold">
                  {item.title}
                </h2>
                <p className="text-sm text-ink-muted">
                  {[
                    p.homeworkKinds[item.kind],
                    item.subjectName,
                    item.groups.join(", "),
                    item.dueOn
                      ? p.homeworkDue.replace("{date}", item.dueOn)
                      : null,
                    p.homeworkPosted.replace(
                      "{date}",
                      formatDate(item.publishedAt, zone),
                    ),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {item.body ? (
                  <p className="whitespace-pre-line">{item.body}</p>
                ) : null}
                {item.hasFile ? (
                  <a
                    href={`/student/homework/${item.id}/file`}
                    className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
                  >
                    {p.homeworkDownload.replace("{name}", item.fileName ?? "")}
                  </a>
                ) : null}
              </article>
            </li>
          ))}
        </ul>
      )}
      {activities?.length ? (
        <section aria-labelledby="practice" className="flex flex-col gap-3">
          <h2 id="practice" className="text-xl font-semibold">
            {m.activitiesHeading}
          </h2>
          <ul className="flex flex-col gap-3">
            {activities.map((a) => (
              <li key={a.id}>
                <article className={cn(cardClass, "flex flex-col gap-2")}>
                  <h3 className="text-wrap-name text-lg font-semibold">
                    {a.title}
                  </h3>
                  <p className="text-sm text-ink-muted">
                    {m.activitiesMeta
                      .replace("{subject}", a.subjectName)
                      .replace("{concept}", a.conceptTitle)}
                  </p>
                  <ActivityContentView
                    content={a.content}
                    answers={false}
                    lang="hi"
                  />
                  <details>
                    <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand underline underline-offset-4">
                      {m.activitiesText}
                    </summary>
                    <pre className="whitespace-pre-wrap font-sans text-sm">
                      {a.text}
                    </pre>
                  </details>
                </article>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
