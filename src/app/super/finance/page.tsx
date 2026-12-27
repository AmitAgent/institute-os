import { StatTile } from "@/components/ui/stat-tile";
import Link from "next/link";
import {
  fill,
  FinancePage,
  money,
} from "@/app/super/_components/finance-parts";
import { messages } from "@/lib/messages";
import { listApprovals } from "@/modules/super-admin/approvals";
import { getBalances } from "@/modules/super-admin/finance";
import { requirePartner } from "@/modules/super-admin/partners";
import { requireProvider } from "@/modules/super-admin/session";

const f = messages.superAdmin.finance;

export default async function FinanceOverviewPage() {
  const provider = await requireProvider();
  const partner = await requirePartner(provider);
  const [b, approvals] = await Promise.all([getBalances(), listApprovals()]);
  const waiting = approvals.filter((a) => a.status === "waiting").length;
  const cards: [string, number][] = [
    [f.cards.revenue, b.revenue],
    [f.cards.expenses, b.expenses],
    [b.profit < 0 ? f.cards.loss : f.cards.profit, Math.abs(b.profit)],
    [f.cards.cash, b.cash],
    [
      b.unshared < 0 ? f.cards.unsharedLoss : f.cards.unshared,
      Math.abs(b.unshared),
    ],
  ];
  return (
    <FinancePage partner={partner} title={f.title} intro={f.intro}>
      {waiting ? (
        <Link
          href="/super/finance/approvals"
          className="inline-flex min-h-11 items-center self-start font-semibold font-medium text-brand underline underline-offset-4"
        >
          {fill(f.waiting, { count: String(waiting) })}
        </Link>
      ) : null}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {cards.map(([label, paise]) => (
          <StatTile key={label} label={label} value={money(paise)} />
        ))}
      </dl>
      <div className="grid gap-4 lg:grid-cols-2">
        {b.partners.map((p) => (
          <section
            key={p.id}
            className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
          >
            <div>
              <h2 className="text-lg font-semibold break-words">{p.name}</h2>
              <p className="text-sm text-ink-muted">
                {fill(f.partner.share, { share: String(p.shareBps / 100) })}
              </p>
            </div>
            <dl className="flex flex-col gap-1">
              {(
                [
                  [f.partner.invested, p.invested],
                  [f.partner.withdrawn, p.withdrawn],
                  [f.partner.contribution, p.contribution],
                  [f.partner.current, p.current],
                  [f.partner.balance, p.balance],
                  [f.partner.owed, p.owed],
                ] as const
              ).map(([label, paise]) => (
                <div key={label} className="flex justify-between gap-4">
                  <dt className="text-ink-muted">{label}</dt>
                  <dd className="font-semibold whitespace-nowrap">
                    {money(paise)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </FinancePage>
  );
}
