import { DataTable } from "@/components/ui/table";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getRunningCosts } from "@/modules/growth";
import { requirePermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const m = messages.costs;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`;
const monthName = (ym: string) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** Running costs (Phase 66, ADR-0071): AI against the caps, and what is billed separately. Owner only. */
export default async function CostsPage() {
  const access = await requirePermission("maintenance.view");
  const costs = await getRunningCosts(getDb(), access);
  const ai = (
    spent: number,
    calls: number,
    refused: number,
    cap: number | null,
  ) => (
    <>
      <span className="font-medium">{usd(spent)}</span>
      <span className="block text-sm text-ink-muted">
        {fill(m.calls, { n: calls })}
        {refused ? ` · ${fill(m.refused, { n: refused })}` : ""}
        {cap
          ? ` · ${fill(m.ofCap, { percent: Math.round((spent / cap) * 100) })}`
          : ""}
      </span>
    </>
  );
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <PageHeader
        title={m.title}
        description={
          <div className="flex flex-col gap-1">
            <p>{m.intro}</p>
            <p>
              {fill(m.caps, {
                edu: costs.educationCapMicroUsd
                  ? usd(costs.educationCapMicroUsd)
                  : m.noCap,
                asst: costs.assistantCapMicroUsd
                  ? usd(costs.assistantCapMicroUsd)
                  : m.noCap,
              })}{" "}
              {m.setCaps}
            </p>
          </div>
        }
      />
      <DataTable
        caption={m.title}
        headers={[
          m.month,
          m.educationAi,
          m.assistant,
          m.whatsapp,
          m.email,
          m.payments,
        ]}
        rows={costs.months.map((row) => [
          monthName(row.month),
          ai(
            row.educationAiMicroUsd,
            row.educationAiCalls,
            row.educationAiBlocked,
            costs.educationCapMicroUsd,
          ),
          ai(
            row.assistantMicroUsd,
            row.assistantCalls,
            row.assistantBlocked,
            costs.assistantCapMicroUsd,
          ),
          row.whatsappSent,
          row.emailSent,
          row.onlinePayments,
        ])}
      />
      <section className="flex flex-col gap-2 rounded-card border border-line bg-surface p-card shadow-card">
        <h2 className="text-lg font-semibold">{m.separatelyTitle}</h2>
        <p>{m.separately}</p>
        <Link
          href="/admin/maintenance"
          className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
        >
          {m.maintenance}
        </Link>
      </section>
    </div>
  );
}
