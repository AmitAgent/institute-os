import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { EarlyWarningEvidenceText } from "@/components/students/early-warning-evidence";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { listFlags } from "@/modules/students/early-warning";
import { scanNowAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.earlyWarning;

/** Early-warning flags to review (Phase 74, ADR-0079). Staff only; never shown to students or families. */
export default async function EarlyWarningPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; outcome?: string }>;
}) {
  const access = await requirePermission("early_warning.review");
  const { status, outcome } = await searchParams;
  const flags = await listFlags(getDb(), access, { status });
  if (flags === null) return <Alert variant="info">{m.off}</Alert>;
  const current = status === "reviewed" || status === "all" ? status : "open";
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <nav aria-label={m.title} className="flex flex-wrap gap-4">
        {(["open", "reviewed", "all"] as const).map((s) => (
          <Link
            key={s}
            href={`/admin/early-warning?status=${s}`}
            aria-current={current === s ? "page" : undefined}
            className="inline-flex min-h-11 items-center underline aria-[current=page]:font-semibold"
          >
            {m.filters[s]}
          </Link>
        ))}
        {can(access, "early_warning.manage") ? (
          <Link
            href="/admin/early-warning/settings"
            className="inline-flex min-h-11 items-center underline"
          >
            {m.settingsLink}
          </Link>
        ) : null}
      </nav>
      {can(access, "early_warning.manage") ? (
        <form action={scanNowAction}>
          <button
            type="submit"
            className="min-h-11 rounded-md border border-slate-500 px-4 font-medium"
          >
            {m.scan}
          </button>
        </form>
      ) : null}
      {flags.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {flags.map((f) => (
            <li
              key={f.id}
              className="flex flex-col gap-1 rounded-md border border-slate-300 p-4"
            >
              <Link
                href={`/admin/early-warning/${f.id}`}
                className="inline-flex min-h-11 flex-wrap items-center gap-1 font-medium underline"
              >
                <span className="text-wrap-name">{f.studentName}</span> ·{" "}
                {m.kinds[f.kind]} · {m.statuses[f.status]}
              </Link>
              <p className="text-sm text-slate-700">
                {m.raisedOn.replace("{day}", f.raisedOn)}
              </p>
              <EarlyWarningEvidenceText evidence={f.evidence} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
