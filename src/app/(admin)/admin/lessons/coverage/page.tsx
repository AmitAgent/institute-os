import Link from "next/link";
import { notFound } from "next/navigation";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listCoverageChoices } from "@/modules/education/lessons";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";

export const dynamic = "force-dynamic";

const m = messages.lessons;

/** Coverage choices (Phase 59): each class or batch the person may open, with its subjects. */
export default async function CoveragePage() {
  const access = await requirePermission("portal.admin.access");
  if (!can(access, "lessons.read") && !can(access, "lessons.record"))
    notFound();
  const choices = await listCoverageChoices(getDb(), access);
  const groups = new Map<string, typeof choices>();
  for (const c of choices)
    groups.set(c.groupKey, [...(groups.get(c.groupKey) ?? []), c]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/lessons", label: m.back }}
        title={m.coverageTitle}
        description={m.coverageIntro}
      />
      {groups.size === 0 ? (
        <EmptyState title={m.coverageEmpty} />
      ) : (
        [...groups].map(([key, subjects]) => (
          <Card
            key={key}
            id={key.replace(":", "-")}
            title={subjects[0]!.groupLabel}
          >
            <ul className="flex flex-wrap gap-x-5 gap-y-1">
              {subjects.map((c) => (
                <li key={c.subjectId}>
                  <Link
                    href={`/admin/lessons/coverage/${encodeURIComponent(key)}/${c.subjectId}`}
                    aria-label={`${c.subjectName}, ${c.groupLabel}`}
                    className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                  >
                    {c.subjectName}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ))
      )}
    </div>
  );
}
