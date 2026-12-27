import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listEntryChoices } from "@/modules/education/practice";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";

export const dynamic = "force-dynamic";

const m = messages.practice;
const types = messages.activities.types as Record<string, string>;

/** Published question activities a teacher may enter printed answers for (Phase 62). `practice.enter`. */
export default async function PracticeAdminPage() {
  const access = await requirePermission("practice.enter");
  const db = getDb();
  const [on, choices] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.practice"),
    listEntryChoices(db, access),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.adminTitle} description={m.adminIntro} />
      {can(access, "practice.configure") ? (
        <Link
          href="/admin/practice/settings"
          className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
        >
          {m.adminSettings}
        </Link>
      ) : null}
      {!on ? (
        <Alert variant="info">{m.adminOff}</Alert>
      ) : choices.length === 0 ? (
        <EmptyState title={m.adminNone} />
      ) : (
        <ul className="flex flex-col gap-3">
          {choices.map((c) => (
            <li key={c.activityId}>
              <article className="flex flex-col gap-2 rounded-card border border-line bg-surface p-card shadow-card">
                <h2 className="text-wrap-name text-lg font-semibold">
                  {c.title}
                </h2>
                <p className="text-sm text-ink-muted">
                  {types[c.type] ?? c.type} · {c.subjectName}
                </p>
                <ul className="flex flex-wrap gap-3">
                  {c.groups.map((g) => (
                    <li key={g.key}>
                      <Link
                        href={`/admin/practice/${c.activityId}?group=${encodeURIComponent(g.key)}`}
                        className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                      >
                        {g.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </article>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
