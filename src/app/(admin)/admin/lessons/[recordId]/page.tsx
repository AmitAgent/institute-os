import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AddConceptsForm,
  AttachReferenceForm,
  ButtonForm,
  ConfirmLessonForm,
  CorrectLessonForm,
  DraftForm,
  ReviewConceptForm,
  ReviewLessonForm,
} from "@/components/education/lesson-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  attachableReferences,
  lessonReferences,
} from "@/modules/education/curriculum";
import { getLessonRecord } from "@/modules/education/lessons";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import {
  addConceptsAction,
  attachReferenceAction,
  confirmLessonAction,
  correctLessonAction,
  detachReferenceAction,
  removeConceptAction,
  reviewConceptAction,
  reviewLessonAction,
  structureNoteAction,
  updateDraftAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.lessons;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
const dateOf = (d: Date) => d.toISOString().slice(0, 10);

/**
 * One lesson record (Phase 59): the original note as typed, its concepts (AI suggestions marked and waiting for the
 * teacher), confirm with an explicit syllabus tick, corrections that keep earlier versions, and a coordinator's
 * “seen”. Readers in the branch, the teacher who wrote it, or a teacher of the group; anyone else gets 404.
 */
export default async function LessonRecordPage({
  params,
}: {
  params: Promise<{ recordId: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const db = getDb();
  const view = await getLessonRecord(db, access, (await params).recordId);
  if (!view) notFound();
  const [on, ai, conceptsOn, attached] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.lessons"),
    isFeatureEnabled(db, access.tenantId, "education.ai"),
    isFeatureEnabled(db, access.tenantId, "education.concepts"),
    lessonReferences(db, access.tenantId, view.id),
  ]);
  const attachable =
    view.mine && conceptsOn
      ? (await attachableReferences(db, access, view.subjectId)).map((r) => ({
          value: r.id,
          label: r.pages ? `${r.title} (${r.pages})` : r.title,
        }))
      : [];
  const draft = view.status === "draft";
  const edit = view.mine && on;
  const units = view.units.map((u) => ({ value: u.id, label: u.title }));
  const pending = view.concepts.filter((c) => c.reviewStatus === "pending");
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/lessons", label: m.back }}
        title={fill(m.recordTitle, {
          subject: view.subjectName,
          group: view.groupLabel,
          date: view.taughtOn,
        })}
        description={
          <>
            {fill(m.teacher, { name: view.teacherName })} ·{" "}
            {m.status[view.status]}
            {view.version > 1
              ? ` · ${fill(m.versionOf, { version: view.version })}`
              : ""}
            {view.unitTitle ? ` · ${view.unitTitle}` : ""}
          </>
        }
      />
      {!on ? <Alert variant="info">{m.off}</Alert> : null}

      <section aria-labelledby="note" className="flex flex-col gap-2">
        <h2 id="note" className="text-lg font-semibold">
          {m.original}
        </h2>
        <p
          lang={view.language === "en" ? "en" : "hi"}
          className="whitespace-pre-wrap rounded-control bg-sunken p-3"
        >
          {view.note}
        </p>
        {edit && draft ? (
          <details>
            <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand underline underline-offset-4">
              {m.editDraft}
            </summary>
            <DraftForm
              action={updateDraftAction}
              recordId={view.id}
              note={view.note}
              language={view.language}
              unitId={view.unitId}
              units={units}
            />
          </details>
        ) : null}
      </section>

      <section aria-labelledby="concepts" className="flex flex-col gap-3">
        <h2 id="concepts" className="text-lg font-semibold">
          {m.concepts}
        </h2>
        {view.concepts.length === 0 ? (
          <p className="text-ink-muted">{m.conceptsNone}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {view.concepts.map((c) => (
              <li
                key={c.id}
                className={`flex flex-col gap-2 rounded-control border p-3 bg-surface ${
                  c.reviewStatus === "pending"
                    ? "border-warning-line"
                    : "border-line"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={
                      c.reviewStatus === "rejected"
                        ? "text-ink-muted line-through"
                        : "font-medium"
                    }
                  >
                    {c.title}
                  </span>
                  <span className="rounded-badge bg-sunken px-2 py-0.5 text-xs">
                    {c.source === "ai_draft" ? m.sourceAi : m.sourceTeacher}
                  </span>
                  {c.reviewStatus === "pending" ? (
                    <span className="rounded-badge bg-warning-soft px-2 py-0.5 text-xs">
                      {m.pending}
                    </span>
                  ) : c.reviewStatus === "rejected" ? (
                    <span className="text-xs">{m.rejected}</span>
                  ) : null}
                </div>
                {c.description ? (
                  <p className="text-sm text-ink-muted">{c.description}</p>
                ) : null}
                {(attached.get(c.id) ?? []).length ? (
                  <ul
                    aria-label={m.references}
                    className="flex flex-col gap-1 text-sm"
                  >
                    {(attached.get(c.id) ?? []).map((a) => (
                      <li
                        key={a.id}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <Link
                          href={`/admin/concepts/references/${a.referenceId}`}
                          className="underline"
                        >
                          {a.title}
                        </Link>
                        {a.pages ? <span>{a.pages}</span> : null}
                        {view.mine && conceptsOn ? (
                          <ButtonForm
                            action={detachReferenceAction}
                            label={m.detach}
                            pending={m.saving}
                            values={{ recordId: view.id, attachmentId: a.id }}
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {view.mine && conceptsOn && c.reviewStatus === "accepted" ? (
                  <details>
                    <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-brand underline underline-offset-4">
                      {m.attach}
                    </summary>
                    {attachable.length ? (
                      <AttachReferenceForm
                        action={attachReferenceAction}
                        recordId={view.id}
                        lessonConceptId={c.id}
                        references={attachable}
                      />
                    ) : (
                      <p className="text-sm text-ink-muted">{m.noReferences}</p>
                    )}
                  </details>
                ) : null}
                {edit && draft && c.reviewStatus === "pending" ? (
                  <ReviewConceptForm
                    action={reviewConceptAction}
                    recordId={view.id}
                    conceptId={c.id}
                    title={c.title}
                    description={c.description}
                  />
                ) : null}
                {edit && draft && c.reviewStatus !== "pending" ? (
                  <ButtonForm
                    action={removeConceptAction}
                    label={m.remove}
                    pending={m.saving}
                    values={{ recordId: view.id, conceptId: c.id }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {edit && draft ? (
          <>
            <AddConceptsForm action={addConceptsAction} recordId={view.id} />
            {ai ? (
              <div className="flex flex-col gap-1">
                <p className="text-sm text-ink-muted">{m.structureHint}</p>
                <ButtonForm
                  action={structureNoteAction}
                  label={m.structure}
                  pending={m.structuring}
                  values={{ recordId: view.id }}
                />
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      {edit && draft ? (
        <section aria-labelledby="confirm" className="flex flex-col gap-2">
          <h2 id="confirm" className="sr-only">
            {m.confirm}
          </h2>
          {pending.length ? (
            <p className="text-sm text-warning">{m.pending}</p>
          ) : null}
          <ConfirmLessonForm
            action={confirmLessonAction}
            recordId={view.id}
            hasUnit={Boolean(view.unitId)}
          />
        </section>
      ) : null}

      {edit && !draft ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand underline underline-offset-4">
            {m.correct}
          </summary>
          <CorrectLessonForm
            action={correctLessonAction}
            recordId={view.id}
            note={view.note}
            language={view.language}
            unitId={view.unitId}
            units={units}
            concepts={view.concepts
              .filter((c) => c.reviewStatus === "accepted")
              .map((c) => c.title)}
          />
        </details>
      ) : null}

      {view.reviewedAt && view.reviewedByName ? (
        <Alert variant="success">
          {fill(m.reviewedBy, {
            name: view.reviewedByName,
            date: dateOf(view.reviewedAt),
          })}
          {view.reviewNote ? `: ${view.reviewNote}` : ""}
        </Alert>
      ) : null}
      {view.canReview ? (
        <ReviewLessonForm action={reviewLessonAction} recordId={view.id} />
      ) : null}

      {view.history.length ? (
        <section aria-labelledby="earlier" className="flex flex-col gap-2">
          <h2 id="earlier" className="text-lg font-semibold">
            {m.earlier}
          </h2>
          <ol className="flex flex-col gap-2">
            {view.history.map((h) => (
              <li
                key={h.version}
                className="rounded-control border border-line p-3 bg-surface"
              >
                <p className="text-sm text-ink-muted">
                  {fill(m.correctedBy, {
                    version: h.version,
                    name: h.correctedByName,
                    date: dateOf(h.at),
                    reason: h.reason,
                  })}
                </p>
                <p className="whitespace-pre-wrap">{h.note}</p>
                {h.concepts.length ? (
                  <p className="text-sm text-ink-muted">
                    {h.concepts.join(" · ")}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
