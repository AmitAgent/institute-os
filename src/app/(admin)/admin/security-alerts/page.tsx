import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import type { SecurityAlertKind } from "@/lib/db/schema/security";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { listSecurityAlerts } from "@/modules/identity-access/security-alerts";
import { acknowledgeAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.securityAlerts;
const time = (d: Date) =>
  d.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });

function describe(
  kind: SecurityAlertKind,
  who: string | null,
  details: Record<string, string | number>,
): string {
  let text: string = m.details[kind].replace("{who}", who ?? m.someone);
  for (const [k, v] of Object.entries(details))
    text = text.replace(`{${k}}`, String(v));
  return text;
}

/** Unusual-activity alerts for the owner (Phase 56, ADR-0084). */
export default async function SecurityAlertsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; outcome?: string }>;
}) {
  const access = await requirePermission("security.alerts");
  const { status, outcome } = await searchParams;
  const seen = status === "seen";
  const alerts =
    (await listSecurityAlerts(getDb(), access, { open: !seen })) ?? [];
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <nav aria-label={m.title} className="flex gap-4">
        <Link
          href="/admin/security-alerts"
          aria-current={!seen ? "page" : undefined}
          className="inline-flex min-h-11 items-center underline aria-[current=page]:font-semibold"
        >
          {m.open}
        </Link>
        <Link
          href="/admin/security-alerts?status=seen"
          aria-current={seen ? "page" : undefined}
          className="inline-flex min-h-11 items-center underline aria-[current=page]:font-semibold"
        >
          {m.seen}
        </Link>
      </nav>
      {alerts.length === 0 ? <p>{m.none}</p> : null}
      <ul className="flex flex-col gap-4">
        {alerts.map((a) => (
          <li
            key={a.id}
            className="flex flex-col gap-1 border-t border-slate-200 pt-2"
          >
            <span className="font-semibold">{m.kinds[a.kind]}</span>
            <span>{describe(a.kind, a.subject, a.details)}</span>
            <span className="text-sm text-slate-700">{time(a.occurredAt)}</span>
            {a.acknowledgedAt ? (
              <span className="text-sm">
                {m.seenBy.replace("{name}", a.acknowledgedBy ?? "")}
              </span>
            ) : (
              <form action={acknowledgeAction}>
                <input type="hidden" name="alertId" value={a.id} />
                <button
                  type="submit"
                  className="min-h-11 rounded-md border border-slate-500 px-4 font-medium"
                >
                  {m.acknowledge}
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
