import { randomUUID } from "node:crypto";
import { FieldsForm } from "@/components/super/fields";
import {
  fill,
  FinancePage,
  money,
  moneyFields,
  panel,
} from "@/app/super/_components/finance-parts";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { MAINTENANCE_FEE_PAISE } from "@/lib/db/schema";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { addDays } from "@/modules/maintenance";
import { listInstituteMoney } from "@/modules/super-admin/finance";
import { ledgerGaps } from "@/modules/super-admin/ledger-sync";
import { requirePartner } from "@/modules/super-admin/partners";
import { requireProvider } from "@/modules/super-admin/session";
import { recordSetupPaymentAction, syncLedgerAction } from "../actions";

const m = messages.superAdmin;
const f = m.finance;
const i = f.institutes;

export default async function InstitutePaymentsPage() {
  const provider = await requireProvider();
  const partner = await requirePartner(provider);
  const [institutes, { gaps, unreachable }] = await Promise.all([
    listInstituteMoney(),
    ledgerGaps(),
  ]);
  const owing = institutes.filter((x) => x.setupPendingPaise > 0);
  return (
    <FinancePage partner={partner} title={f.nav.institutes} intro={i.intro}>
      {unreachable.length ? (
        <Alert variant="warning">
          {fill(f.sync.unreachable, { names: unreachable.join(", ") })}
        </Alert>
      ) : null}
      <Table
        caption={f.nav.institutes}
        headers={[
          i.institute,
          i.setupFee,
          i.received,
          i.pending,
          i.monthly,
          i.nextDue,
          i.payments,
        ]}
        emptyTitle={m.noInstitutes}
        rows={institutes.map((x) => [
          x.name,
          x.setupFeePaise === null ? m.none : money(x.setupFeePaise),
          money(x.setupReceivedPaise),
          money(x.setupPendingPaise),
          x.kind === "customer" ? money(MAINTENANCE_FEE_PAISE) : m.none,
          x.kind === "customer" && x.validUntil
            ? formatDay(addDays(x.validUntil, 1))
            : m.none,
          x.payments.length ? (
            <details key="payments">
              <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand underline underline-offset-4">
                {x.payments.length}
              </summary>
              <ul className="flex flex-col gap-1">
                {x.payments.map((p) => (
                  <li key={p.id}>
                    {[
                      formatDay(p.effectiveOn),
                      money(p.amountPaise),
                      f.types[p.type],
                      p.method ? f.methods[p.method] : null,
                      p.reference,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            i.noPayments
          ),
        ])}
      />
      <section className={panel}>
        <h2 className="text-lg font-semibold">{i.record}</h2>
        {owing.length ? (
          <FieldsForm
            action={recordSetupPaymentAction}
            hidden={{ key: randomUUID() }}
            fields={[
              {
                name: "slug",
                label: i.institute,
                hint: i.recordHint,
                type: "select",
                required: true,
                options: [
                  { value: "", label: m.choose },
                  ...owing.map((x) => ({
                    value: x.slug,
                    label: `${x.name} (${i.pending}: ${money(x.setupPendingPaise)})`,
                  })),
                ],
              },
              ...moneyFields(),
            ]}
            submitLabel={f.submit}
            pendingLabel={f.recording}
          />
        ) : (
          <p>{i.nothingDue}</p>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{f.sync.title}</h2>
        {gaps.length ? (
          <>
            <p className="text-ink-muted">{f.sync.intro}</p>
            <Table
              caption={f.sync.title}
              headers={[f.paidOn, f.typeShort, i.institute, m.col.amount]}
              rows={gaps.map((g) => [
                formatDay(g.day),
                f.sync.kinds[g.kind],
                g.slug ?? f.noInstitute,
                money(g.amountPaise),
              ])}
            />
          </>
        ) : (
          <p>{f.sync.none}</p>
        )}
        <div className="self-start">
          <FieldsForm
            action={syncLedgerAction}
            fields={[]}
            submitLabel={f.sync.submit}
            pendingLabel={f.sync.pending}
            variant="secondary"
          />
        </div>
      </section>
    </FinancePage>
  );
}
