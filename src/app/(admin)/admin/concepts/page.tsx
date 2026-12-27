import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  listConcepts,
  listConceptSubjects,
} from "@/modules/education/curriculum";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";

export const dynamic = "force-dynamic";

const m = messages.concepts;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/**
 * Concepts (Phase 60, ADR-0065): the institute's concepts by subject with their reviewed objectives and
 * prerequisites; a filter for concepts without an objective. `concepts.read`; anyone else gets 404.
 */
export default async function ConceptsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; subject?: string; without?: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  if (!can(access, "concepts.read")) notFound();
  const db = getDb();
  const sp = await searchParams;
  const q = sp.q?.slice(0, 80) ?? "";
  const subject = sp.subject ?? "";
  const without = sp.without === "1";
  const [on, subjects, rows] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.concepts"),
    listConceptSubjects(db, access),
    listConcepts(db, access, {
      q,
      subjectId: subject,
      withoutObjective: without,
    }),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.title} description={m.intro} />
      {!on ? <Alert variant="info">{m.off}</Alert> : null}
      <Link
        href="/admin/concepts/references"
        className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
      >
        {m.references}
      </Link>
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.subject}</span>
          <select
            name="subject"
            defaultValue={subject}
            className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
          >
            <option value="">{m.allSubjects}</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.search}</span>
          <input
            name="q"
            defaultValue={q}
            maxLength={80}
            className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
          />
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            name="without"
            value="1"
            defaultChecked={without}
            className="h-5 w-5"
          />
          {m.onlyWithout}
        </label>
        <button type="submit" className={buttonClass("secondary")}>
          {m.searchButton}
        </button>
      </form>
      {rows.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((c) => (
            <li
              key={c.id}
              className="rounded-control border border-line p-3 bg-surface"
            >
              <Link
                href={`/admin/concepts/${c.id}`}
                className="font-medium underline"
              >
                {c.title}
              </Link>{" "}
              <span className="text-sm text-ink-muted">· {c.subjectName}</span>
              <p className="text-sm text-ink-muted">
                {c.objectives
                  ? fill(m.row, {
                      objectives: c.objectives,
                      prerequisites: c.prerequisites,
                    })
                  : m.noObjective}
                {c.draftObjectives
                  ? ` · ${fill(m.rowDrafts, { count: c.draftObjectives })}`
                  : ""}
                {c.lastTaughtOn
                  ? ` · ${fill(m.lastTaught, { date: c.lastTaughtOn })}`
                  : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
