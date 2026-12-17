import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myLearning } from "@/modules/student-portal";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.studentPortal;
const p = messages.parentPortal;

/** Homework, resources and published live-class notes and quizzes for the student's own groups (Phase 47). */
export default async function StudentHomeworkPage() {
  const access = await requirePermission("portal.student.access");
  const [items, tenant] = await Promise.all([
    myLearning(getDb(), access),
    requireTenant(),
  ]);
  const zone = tenant.settings.timezone;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.homeworkTitle}</h1>
        <p className="text-slate-700">{m.homeworkIntro}</p>
      </div>
      {items === null ? (
        <Alert variant="info">{m.notLinked}</Alert>
      ) : items.length === 0 ? (
        <EmptyState title={m.homeworkNone} />
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id}>
              <article className="flex flex-col gap-2 rounded-md border border-slate-300 p-4">
                <h2 className="text-wrap-name text-lg font-semibold">
                  {item.title}
                </h2>
                <p className="text-sm text-slate-700">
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
                    className="inline-flex min-h-11 items-center self-start underline"
                  >
                    {p.homeworkDownload.replace("{name}", item.fileName ?? "")}
                  </a>
                ) : null}
              </article>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
