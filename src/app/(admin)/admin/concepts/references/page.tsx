import Link from "next/link";
import { notFound } from "next/navigation";
import { ReferenceForm } from "@/components/education/concept-forms";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  listReferences,
  referenceChoices,
} from "@/modules/education/curriculum";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { createReferenceAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.references;

/**
 * Resource references (Phase 60, ADR-0065): published references for readers, your drafts, and a form to add one.
 * `concepts.read` or `references.manage`; anyone else gets 404.
 */
export default async function ReferencesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; kind?: string; archived?: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const manage = can(access, "references.manage");
  if (!manage && !can(access, "concepts.read")) notFound();
  const db = getDb();
  const sp = await searchParams;
  const q = sp.q?.slice(0, 80) ?? "";
  const kind = sp.kind ?? "";
  const archived = sp.archived === "1";
  const [on, rows, choices] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.concepts"),
    listReferences(db, access, {
      q,
      kind,
      status: archived ? "archived" : undefined,
    }),
    referenceChoices(db, access),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/concepts"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.toConcepts}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
        <Link
          href="/admin/concepts/library"
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {messages.library.open}
        </Link>
      </div>
      {!on ? <Alert variant="info">{messages.concepts.off}</Alert> : null}
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.kind}</span>
          <select
            name="kind"
            defaultValue={kind}
            className="min-h-11 rounded-md border border-slate-500 px-3"
          >
            <option value="">{m.anyKind}</option>
            {Object.entries(m.kinds).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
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
            className="min-h-11 rounded-md border border-slate-500 px-3"
          />
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            name="archived"
            value="1"
            defaultChecked={archived}
            className="h-5 w-5"
          />
          {m.archivedToggle}
        </label>
        <button
          type="submit"
          className="min-h-11 rounded-md border border-slate-500 px-3"
        >
          {m.searchButton}
        </button>
      </form>
      {rows.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.id} className="rounded-md border border-slate-300 p-3">
              <Link
                href={`/admin/concepts/references/${r.id}`}
                className="font-medium underline"
              >
                {r.title}
              </Link>
              <p className="text-sm text-slate-700">
                {m.kinds[r.kind]}
                {r.subjectName ? ` · ${r.subjectName}` : ""}
                {r.board ? ` · ${r.board}` : ""}
                {r.edition ? ` · ${r.edition}` : ""}
                {r.pages ? ` · ${r.pages}` : ""}
                {" · "}
                {m.status[r.status]}
                {" · "}
                {r.authorisedUse ? m.uses[r.authorisedUse] : m.useNone}
              </p>
            </li>
          ))}
        </ul>
      )}
      {manage && on ? (
        <section aria-labelledby="new" className="flex flex-col gap-3">
          <h2 id="new" className="text-lg font-semibold">
            {m.new}
          </h2>
          <ReferenceForm
            action={createReferenceAction}
            subjects={choices.subjects}
            items={choices.items}
          />
        </section>
      ) : null}
    </div>
  );
}
