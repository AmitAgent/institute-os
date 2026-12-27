import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader title={m.title} description={m.intro} />
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <nav aria-label={m.title} className="flex flex-wrap gap-4">
        {(["open", "reviewed", "all"] as const).map((s) => (
          <Link
            key={s}
            href={`/admin/early-warning?status=${s}`}
            aria-current={current === s ? "page" : undefined}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4 aria-[current=page]:font-semibold"
          >
            {m.filters[s]}
          </Link>
        ))}
        {can(access, "early_warning.manage") ? (
          <Link
            href="/admin/early-warning/settings"
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.settingsLink}
          </Link>
        ) : null}
      </nav>
      {can(access, "early_warning.manage") ? (
        <form action={scanNowAction}>
          <button type="submit" className={buttonClass("secondary")}>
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
              className="flex flex-col gap-1 rounded-control border border-line p-4 bg-surface"
            >
              <Link
                href={`/admin/early-warning/${f.id}`}
                className="inline-flex min-h-11 flex-wrap items-center gap-1 font-medium text-brand underline underline-offset-4"
              >
                <span className="text-wrap-name">{f.studentName}</span> ·{" "}
                {m.kinds[f.kind]} · {m.statuses[f.status]}
              </Link>
              <p className="text-sm text-ink-muted">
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
