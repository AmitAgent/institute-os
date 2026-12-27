import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ObjectiveForm,
  PrerequisiteForm,
  ReviewObjectiveForm,
} from "@/components/education/concept-forms";
import { ButtonForm } from "@/components/education/lesson-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getConcept } from "@/modules/education/curriculum";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import {
  addObjectiveAction,
  addPrerequisiteAction,
  retireObjectiveAction,
  retirePrerequisiteAction,
  reviewObjectiveAction,
  reviewPrerequisiteAction,
  suggestConceptAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.concepts;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/**
 * One concept (Phase 60): objectives (AI suggestions marked, waiting for a teacher), what it builds on and what needs
 * it, and references attached in lessons. Teachers of the subject and syllabus managers change it; readers in the
 * branch read it; anyone else gets 404.
 */
export default async function ConceptPage({
  params,
}: {
  params: Promise<{ conceptId: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const db = getDb();
  const view = await getConcept(db, access, (await params).conceptId);
  if (!view) notFound();
  const [on, ai] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.concepts"),
    isFeatureEnabled(db, access.tenantId, "education.ai"),
  ]);
  const edit = view.canEdit && on;
  const objectives = view.objectives.filter((o) => o.status !== "retired");
  const links = view.prerequisites.filter((p) => p.status !== "retired");
  const linked = new Set(links.map((p) => p.conceptId));
  const candidates = view.candidates
    .filter((c) => !linked.has(c.id))
    .map((c) => ({
      value: c.id,
      label:
        c.subjectName === view.subjectName
          ? c.title
          : `${c.title} (${c.subjectName})`,
    }));
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/concepts", label: m.back }}
        title={view.title}
        description={
          <div className="flex flex-col gap-1">
            <p>
              <>
                {view.subjectName}
                {view.description ? ` · ${view.description}` : ""}
              </>
            </p>
            <p className="text-sm text-ink-muted">
              {view.lessons.times
                ? fill(m.taughtTimes, {
                    times: view.lessons.times,
                    date: view.lessons.lastTaughtOn ?? "",
                  })
                : m.neverTaught}
            </p>
          </div>
        }
      />
      {!on ? <Alert variant="info">{m.off}</Alert> : null}
      {on && !view.canEdit ? (
        <p className="text-sm text-ink-muted">{m.readOnly}</p>
      ) : null}

      <section aria-labelledby="objectives" className="flex flex-col gap-3">
        <h2 id="objectives" className="text-lg font-semibold">
          {m.objectives}
        </h2>
        <p className="text-sm text-ink-muted">{m.objectivesHint}</p>
        {objectives.length === 0 ? (
          <p className="text-ink-muted">{m.objectivesNone}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {objectives.map((o) => (
              <li
                key={o.id}
                className={`flex flex-col gap-2 rounded-control border p-3 bg-surface ${
                  o.status === "draft" ? "border-warning-line" : "border-line"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{o.statement}</span>
                  <span className="rounded-badge bg-sunken px-2 py-0.5 text-xs">
                    {m.evidenceTypes[o.evidenceType]}
                  </span>
                  {o.status === "draft" ? (
                    <span className="rounded-badge bg-warning-soft px-2 py-0.5 text-xs">
                      {m.sourceAi}
                    </span>
                  ) : null}
                </div>
                {edit && o.status === "draft" ? (
                  <ReviewObjectiveForm
                    action={reviewObjectiveAction}
                    conceptId={view.id}
                    objectiveId={o.id}
                    statement={o.statement}
                    evidenceType={o.evidenceType}
                  />
                ) : null}
                {edit && o.status === "reviewed" ? (
                  <ButtonForm
                    action={retireObjectiveAction}
                    label={m.retire}
                    pending={m.saving}
                    values={{ conceptId: view.id, objectiveId: o.id }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {edit ? (
          <ObjectiveForm action={addObjectiveAction} conceptId={view.id} />
        ) : null}
      </section>

      <section aria-labelledby="prerequisites" className="flex flex-col gap-3">
        <h2 id="prerequisites" className="text-lg font-semibold">
          {m.prerequisites}
        </h2>
        <p className="text-sm text-ink-muted">{m.prerequisitesHint}</p>
        {links.length === 0 ? (
          <p className="text-ink-muted">{m.prerequisitesNone}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {links.map((p) => (
              <li
                key={p.id}
                className={`flex flex-col gap-2 rounded-control border p-3 bg-surface ${
                  p.status === "draft" ? "border-warning-line" : "border-line"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm">{m.relation[p.relation]}</span>
                  <Link
                    href={`/admin/concepts/${p.conceptId}`}
                    className="font-medium underline"
                  >
                    {p.title}
                  </Link>
                  {p.subjectName !== view.subjectName ? (
                    <span className="text-sm text-ink-muted">
                      ({p.subjectName})
                    </span>
                  ) : null}
                  {p.status === "draft" ? (
                    <span className="rounded-badge bg-warning-soft px-2 py-0.5 text-xs">
                      {m.sourceAi}
                    </span>
                  ) : null}
                </div>
                {edit && p.status === "draft" ? (
                  <div className="flex flex-wrap gap-2">
                    <ButtonForm
                      action={reviewPrerequisiteAction}
                      label={m.accept}
                      pending={m.saving}
                      variant="primary"
                      values={{
                        conceptId: view.id,
                        linkId: p.id,
                        decision: "accept",
                      }}
                    />
                    <ButtonForm
                      action={reviewPrerequisiteAction}
                      label={m.reject}
                      pending={m.saving}
                      values={{
                        conceptId: view.id,
                        linkId: p.id,
                        decision: "reject",
                      }}
                    />
                  </div>
                ) : null}
                {edit && p.status === "reviewed" ? (
                  <ButtonForm
                    action={retirePrerequisiteAction}
                    label={m.retire}
                    pending={m.saving}
                    values={{ conceptId: view.id, linkId: p.id }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {edit && candidates.length ? (
          <PrerequisiteForm
            action={addPrerequisiteAction}
            conceptId={view.id}
            candidates={candidates}
          />
        ) : null}
        {view.neededBy.length ? (
          <div className="flex flex-col gap-1">
            <h3 className="font-medium">{m.neededBy}</h3>
            <ul className="flex flex-wrap gap-2">
              {view.neededBy.map((n) => (
                <li key={n.conceptId}>
                  <Link
                    href={`/admin/concepts/${n.conceptId}`}
                    className="underline"
                  >
                    {n.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {edit && ai ? (
        <section className="flex flex-col gap-1">
          <p className="text-sm text-ink-muted">{m.suggestHint}</p>
          <ButtonForm
            action={suggestConceptAction}
            label={m.suggest}
            pending={m.suggesting}
            values={{ conceptId: view.id }}
          />
        </section>
      ) : null}

      <section aria-labelledby="references" className="flex flex-col gap-2">
        <h2 id="references" className="text-lg font-semibold">
          {m.references}
        </h2>
        <p className="text-sm text-ink-muted">{m.referencesHint}</p>
        {view.references.length === 0 ? (
          <p className="text-ink-muted">{m.referencesNone}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {view.references.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/admin/concepts/references/${r.id}`}
                  className="underline"
                >
                  {r.title}
                </Link>
                <span className="text-sm text-ink-muted">
                  {" "}
                  · {messages.references.kinds[r.kind]}
                  {r.pages ? ` · ${r.pages}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
