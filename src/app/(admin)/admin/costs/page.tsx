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
      <span className="block text-sm text-slate-700">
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
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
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
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-slate-400">
              <th scope="col" className="p-2">
                {m.month}
              </th>
              <th scope="col" className="p-2">
                {m.educationAi}
              </th>
              <th scope="col" className="p-2">
                {m.assistant}
              </th>
              <th scope="col" className="p-2">
                {m.whatsapp}
              </th>
              <th scope="col" className="p-2">
                {m.email}
              </th>
              <th scope="col" className="p-2">
                {m.payments}
              </th>
            </tr>
          </thead>
          <tbody>
            {costs.months.map((row) => (
              <tr
                key={row.month}
                className="border-b border-slate-200 align-top"
              >
                <th scope="row" className="p-2 font-medium">
                  {monthName(row.month)}
                </th>
                <td className="p-2">
                  {ai(
                    row.educationAiMicroUsd,
                    row.educationAiCalls,
                    row.educationAiBlocked,
                    costs.educationCapMicroUsd,
                  )}
                </td>
                <td className="p-2">
                  {ai(
                    row.assistantMicroUsd,
                    row.assistantCalls,
                    row.assistantBlocked,
                    costs.assistantCapMicroUsd,
                  )}
                </td>
                <td className="p-2">{row.whatsappSent}</td>
                <td className="p-2">{row.emailSent}</td>
                <td className="p-2">{row.onlinePayments}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="flex flex-col gap-2 rounded-md border border-slate-300 p-3">
        <h2 className="text-lg font-semibold">{m.separatelyTitle}</h2>
        <p>{m.separately}</p>
        <Link
          href="/admin/maintenance"
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {m.maintenance}
        </Link>
      </section>
    </div>
  );
}
