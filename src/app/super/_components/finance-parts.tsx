import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { SuperHeader } from "@/app/super/_components/super-header";
import type { Field } from "@/components/super/fields";
import { LEDGER_METHODS } from "@/lib/db/schema";
import { messages } from "@/lib/messages";
import { formatPaise } from "@/modules/finance/money";
import { providerToday } from "@/modules/super-admin/input";
import type { PartnerActor } from "@/modules/super-admin/partners";

const f = messages.superAdmin.finance;

/** ₹ with a minus in front, for amounts that may be below zero. */
export const money = (paise: number) =>
  paise < 0 ? `−${formatPaise(-paise)}` : formatPaise(paise);

export const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");

/** A moment as an Indian day and time. */
export const indiaTime = (at: Date) =>
  at.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });

export function FinancePage({
  partner,
  title,
  intro,
  children,
}: {
  partner: PartnerActor;
  title: string;
  intro: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <SuperHeader email={partner.email} />
      <main className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <nav aria-label={f.title} className="flex flex-wrap gap-x-4">
            {(
              [
                ["", f.nav.overview],
                ["/transactions", f.nav.transactions],
                ["/institutes", f.nav.institutes],
                ["/approvals", f.nav.approvals],
                ["/reports", f.nav.reports],
              ] as const
            ).map(([path, label]) => (
              <Link
                key={path}
                href={`/super/finance${path}`}
                className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              >
                {label}
              </Link>
            ))}
          </nav>
          <PageHeader title={title} description={intro} />
        </div>
        {children}
      </main>
    </>
  );
}

export const panel =
  "flex max-w-xl flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card";

export const methodField: Field = {
  name: "method",
  label: f.method,
  type: "select",
  options: LEDGER_METHODS.map((v) => ({ value: v, label: f.methods[v] })),
};

/** Amount, day, method, reference, details and the last check. */
export const moneyFields = (): Field[] => [
  { name: "amount", label: f.amount, maxLength: 15, required: true },
  {
    name: "paidOn",
    label: f.paidOn,
    type: "date",
    required: true,
    saved: providerToday(),
  },
  methodField,
  { name: "reference", label: f.reference, maxLength: 100 },
  {
    name: "description",
    label: f.description,
    type: "textarea",
    maxLength: 1000,
  },
  { name: "confirmed", label: f.confirm, type: "checkbox", required: true },
];
