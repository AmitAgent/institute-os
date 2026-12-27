import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import {
  ActivityForm,
  DraftActivityForm,
} from "@/components/education/activity-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  activityConceptChoices,
  listAgeBands,
  listTemplates,
} from "@/modules/education/activities";
import { PICTURE_SAMPLES } from "@/modules/education/picture-samples";
import { getConcept, listReferences } from "@/modules/education/curriculum";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { createActivityAction, draftActivityAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.activities;

/**
 * A new activity (Phase 61): choose the concept, then write it (optionally from a template) or let AI draft it from
 * the concept, its reviewed objectives and references AI may process. `activities.manage` on the concept.
 */
export default async function NewActivityPage({
  searchParams,
}: {
  searchParams: Promise<{
    concept?: string;
    template?: string;
    sample?: string;
  }>;
}) {
  const access = await requirePermission("activities.manage");
  const db = getDb();
  const sp = await searchParams;
  const [on, ai, concepts, templates, bands] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.activities"),
    isFeatureEnabled(db, access.tenantId, "education.ai"),
    activityConceptChoices(db, access),
    listTemplates(db, access),
    listAgeBands(db, access.tenantId),
  ]);
  if (!on) return <Alert variant="info">{m.off}</Alert>;
  const concept = sp.concept ? await getConcept(db, access, sp.concept) : null;
  if (sp.concept && !concept?.canEdit) notFound();
  const template = templates.find((t) => t.id === sp.template);
  const sample = template
    ? undefined
    : PICTURE_SAMPLES.find((s) => s.id === sp.sample);
  const bandOptions = bands.map((b) => ({
    value: b.id,
    label: `${b.name} (${b.minAge}–${b.maxAge})`,
  }));
  const objectives =
    concept?.objectives
      .filter((o) => o.status === "reviewed")
      .map((o) => ({ value: o.id, label: o.statement })) ?? [];
  const references = concept
    ? (await listReferences(db, access)).filter(
        (r) => r.status === "published" && r.authorisedUse,
      )
    : [];
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/activities", label: m.back }}
        title={m.new}
      />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex max-w-full min-w-0 flex-col gap-1">
          <span className="text-sm font-medium">{m.concept}</span>
          <select
            name="concept"
            defaultValue={concept?.id ?? ""}
            required
            className="min-h-11 max-w-full rounded-control border border-line-strong px-3 bg-surface"
          >
            <option value="">{m.chooseConcept}</option>
            {concepts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        {templates.length ? (
          <label className="flex max-w-full min-w-0 flex-col gap-1">
            <span className="text-sm font-medium">{m.template}</span>
            <select
              name="template"
              defaultValue={template?.id ?? ""}
              className="min-h-11 max-w-full rounded-control border border-line-strong px-3 bg-surface"
            >
              <option value="">—</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({m.types[t.type]})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="flex max-w-full min-w-0 flex-col gap-1">
          <span className="text-sm font-medium">{m.sample}</span>
          <select
            name="sample"
            defaultValue={sample?.id ?? ""}
            className="min-h-11 max-w-full rounded-control border border-line-strong px-3 bg-surface"
          >
            <option value="">—</option>
            {PICTURE_SAMPLES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.stage}: {s.title}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={buttonClass("secondary")}>
          {m.next}
        </button>
      </form>
      {concept ? (
        <>
          <p className="text-ink-muted">
            {concept.title} · {concept.subjectName}
          </p>
          {bandOptions.length === 0 ? (
            <Alert variant="warning">{m.bandsNone}</Alert>
          ) : (
            <>
              <ActivityForm
                action={createActivityAction}
                conceptId={concept.id}
                objectives={objectives}
                bands={bandOptions}
                templateId={template?.id}
                type={template?.type}
                body={template?.body ?? sample?.body ?? ""}
                title={sample?.title}
                language={sample?.language}
              />
              {ai ? (
                <section className="flex flex-col gap-2 rounded-card border border-line bg-surface p-card shadow-card">
                  <h2 className="text-lg font-semibold">{m.draftAi}</h2>
                  <DraftActivityForm
                    action={draftActivityAction}
                    conceptId={concept.id}
                    objectives={objectives}
                    bands={bandOptions}
                    references={references.map((r) => ({
                      value: r.id,
                      label: r.pages ? `${r.title} (${r.pages})` : r.title,
                    }))}
                  />
                </section>
              ) : null}
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
