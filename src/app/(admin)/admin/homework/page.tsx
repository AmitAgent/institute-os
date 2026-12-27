import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Badge } from "@/components/exams/exam-parts";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { listStaffLearningItems } from "@/modules/learning";

export const dynamic = "force-dynamic";

const m = messages.homework;
const tone = { draft: "slate", published: "green", archived: "amber" } as const;

/** Homework and resources (Phase 23B.1): the person's own, their classes', and (reviewers) their branches'. */
export default async function HomeworkPage() {
  const access = await requirePermission("homework.read");
  const items = await listStaffLearningItems(getDb(), access);
  const writes =
    can(access, "homework.manage") || can(access, "homework.review");
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <PageHeader
        title={m.title}
        description={m.intro}
        actions={
          writes ? (
            <Link href="/admin/homework/new" className={buttonClass("primary")}>
              {m.newItem}
            </Link>
          ) : null
        }
      />
      {items.length === 0 ? (
        <EmptyState title={m.empty} body="" />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((i) => (
            <li key={i.id}>
              <Link
                href={`/admin/homework/${i.id}`}
                className="flex min-h-11 flex-col gap-1 rounded-control border border-line p-3 transition-colors hover:border-brand hover:bg-brand-soft bg-surface"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-wrap-name font-medium">{i.title}</span>
                  <Badge>{m.kinds[i.kind]}</Badge>
                  <Badge tone={tone[i.status]}>{m.status[i.status]}</Badge>
                </span>
                <span className="text-sm text-ink-muted">
                  {[
                    i.subjectName,
                    i.groups.join(", "),
                    i.dueOn ? m.due.replace("{date}", i.dueOn) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
