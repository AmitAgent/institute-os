import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AuthoriseForm,
  ReferenceForm,
} from "@/components/education/concept-forms";
import { ButtonForm } from "@/components/education/lesson-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getReference, referenceChoices } from "@/modules/education/curriculum";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { shareState } from "@/modules/growth";
import { Button } from "@/components/ui/button";
import { shareAction, withdrawAction } from "../../library/actions";
import {
  archiveReferenceAction,
  authoriseReferenceAction,
  publishReferenceAction,
  updateReferenceAction,
} from "../../actions";

export const dynamic = "force-dynamic";

const m = messages.references;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/**
 * One resource reference (Phase 60): where the material is, its authorised use and whether AI may process it (with
 * the reason when not). Drafts are changed by their author; published references are frozen and only archived.
 */
export default async function ReferencePage({
  params,
  searchParams,
}: {
  params: Promise<{ referenceId: string }>;
  searchParams: Promise<{ share?: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const db = getDb();
  const view = await getReference(db, access, (await params).referenceId);
  if (!view) notFound();
  const on = await isFeatureEnabled(db, access.tenantId, "education.concepts");
  const choices =
    view.canEdit && on ? await referenceChoices(db, access) : null;
  const manage =
    can(access, "references.manage") && view.status !== "archived" && on;
  // Phase 66: the author may share their own published material with other institutes.
  const [sharing, query] = await Promise.all([
    shareState(db, access, view.id),
    searchParams,
  ]);
  const lib = messages.library;
  const shareNotice =
    query.share === "shared"
      ? { ok: true, text: lib.shared }
      : query.share === "withdrawn"
        ? { ok: true, text: lib.withdrawn }
        : query.share === "copied"
          ? { ok: true, text: lib.copied }
          : query.share && query.share in lib.notices
            ? {
                ok: false,
                text: lib.notices[query.share as keyof typeof lib.notices],
              }
            : null;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/concepts/references"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">{view.title}</h1>
        <p className="text-slate-700">
          {m.kinds[view.kind]} · {m.status[view.status]}
          {view.subjectName ? ` · ${view.subjectName}` : ""}
        </p>
      </div>
      {!on ? <Alert variant="info">{messages.concepts.off}</Alert> : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {view.board ? (
          <>
            <dt className="font-medium">{m.board}</dt>
            <dd>{view.board}</dd>
          </>
        ) : null}
        {view.edition ? (
          <>
            <dt className="font-medium">{m.edition}</dt>
            <dd>{view.edition}</dd>
          </>
        ) : null}
        {view.pages ? (
          <>
            <dt className="font-medium">{fill(m.pages, { pages: "" })}</dt>
            <dd>{view.pages}</dd>
          </>
        ) : null}
        {view.url ? (
          <>
            <dt className="font-medium">{m.url}</dt>
            <dd>
              <a
                href={view.url}
                rel="noopener noreferrer"
                target="_blank"
                className="break-all underline"
              >
                {view.url}
              </a>
            </dd>
          </>
        ) : null}
        {view.learningItemTitle ? (
          <>
            <dt className="font-medium">{m.learningItem}</dt>
            <dd>{view.learningItemTitle}</dd>
          </>
        ) : null}
        <dt className="font-medium">{m.use}</dt>
        <dd>
          {view.authorisedUse && view.authorisedOn
            ? fill(m.useRecorded, {
                use: m.uses[view.authorisedUse],
                date: view.authorisedOn,
              })
            : m.useNone}
        </dd>
      </dl>
      {view.note ? <p className="text-sm text-slate-700">{view.note}</p> : null}
      {view.excerpt ? (
        <p className="whitespace-pre-wrap rounded-md bg-slate-50 p-3">
          {view.excerpt}
        </p>
      ) : null}
      {view.processing.ok ? (
        <Alert variant="success">{m.processingOk}</Alert>
      ) : (
        <Alert variant="info">
          {fill(m.processingNo, { reason: view.processing.reason })}
        </Alert>
      )}
      {view.concepts.length ? (
        <section className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">{m.concepts}</h2>
          <ul className="flex flex-wrap gap-2">
            {view.concepts.map((c) => (
              <li key={c.id}>
                <Link href={`/admin/concepts/${c.id}`} className="underline">
                  {c.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {view.canAuthorise && on ? (
        <AuthoriseForm
          action={authoriseReferenceAction}
          referenceId={view.id}
        />
      ) : null}
      {choices ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 underline">
            {m.save}
          </summary>
          <ReferenceForm
            action={updateReferenceAction}
            subjects={choices.subjects}
            items={choices.items}
            referenceId={view.id}
            saved={{
              kind: view.kind,
              title: view.title,
              subjectId: view.subjectId ?? "",
              board: view.board,
              edition: view.edition,
              pageFrom: view.pageFrom ? String(view.pageFrom) : "",
              pageTo: view.pageTo ? String(view.pageTo) : "",
              url: view.url ?? "",
              learningItemId: view.learningItemId ?? "",
              excerpt: view.excerpt,
              note: view.note,
            }}
          />
        </details>
      ) : null}
      {view.status === "published" ? (
        <p className="text-sm text-slate-700">{m.frozen}</p>
      ) : null}
      {manage && view.canEdit ? (
        <ButtonForm
          action={publishReferenceAction}
          label={m.publish}
          pending={m.publishing}
          variant="primary"
          values={{ referenceId: view.id }}
        />
      ) : null}
      {shareNotice?.text ? (
        <Alert variant={shareNotice.ok ? "success" : "warning"}>
          {shareNotice.text}
        </Alert>
      ) : null}
      {sharing ? (
        <section className="flex flex-col gap-2 rounded-md border border-slate-300 p-3">
          <h2 className="text-lg font-semibold">{lib.shareTitle}</h2>
          <p className="text-sm text-slate-700">{lib.shareHint}</p>
          {sharing.sharedId ? (
            <form action={withdrawAction}>
              <input type="hidden" name="referenceId" value={view.id} />
              <input type="hidden" name="sharedId" value={sharing.sharedId} />
              <Button type="submit" variant="secondary">
                {lib.withdraw}
              </Button>
            </form>
          ) : sharing.shareable ? (
            <form action={shareAction}>
              <input type="hidden" name="referenceId" value={view.id} />
              <Button type="submit">{lib.share}</Button>
            </form>
          ) : lib.notShareable[sharing.reason] ? (
            <p className="text-sm">{lib.notShareable[sharing.reason]}</p>
          ) : null}
        </section>
      ) : null}
      {manage && view.canArchive ? (
        <ButtonForm
          action={archiveReferenceAction}
          label={m.archive}
          pending={m.archiving}
          values={{ referenceId: view.id }}
        />
      ) : null}
    </div>
  );
}
