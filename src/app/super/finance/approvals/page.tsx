import { FieldsForm, type Field } from "@/components/super/fields";
import {
  fill,
  FinancePage,
  indiaTime,
  methodField,
  money,
} from "@/app/super/_components/finance-parts";
import { Table } from "@/components/ui/table";
import type { PartnerApprovalAction } from "@/lib/db/schema";
import { messages } from "@/lib/messages";
import { listApprovals } from "@/modules/super-admin/approvals";
import { getBalances } from "@/modules/super-admin/finance";
import { requirePartner } from "@/modules/super-admin/partners";
import { requireProvider } from "@/modules/super-admin/session";
import { decideAction, proposeAction } from "../actions";

const m = messages.superAdmin;
const f = m.finance;
const a = f.approvals;
type Approval = Awaited<ReturnType<typeof listApprovals>>[number];

function what(r: Approval): string {
  const paise = r.payload.amountPaise ?? 0;
  switch (r.action) {
    case "reversal":
      return fill(a.reversalOf, {
        number: r.transaction ?? "",
        purpose: r.transactionPurpose ?? "",
        amount: money(r.transactionPaise ?? 0),
      });
    case "profit_share":
      return fill(paise < 0 ? a.shareLoss : a.shareProfit, {
        amount: money(Math.abs(paise)),
      });
    case "distribution":
      return fill(a.payTo, { amount: money(paise), name: r.paidName ?? "" });
    case "decision":
      return r.note;
  }
}

export default async function ApprovalsPage() {
  const provider = await requireProvider();
  const partner = await requirePartner(provider);
  const [approvals, b] = await Promise.all([listApprovals(), getBalances()]);
  const waiting = approvals.filter((r) => r.status === "waiting");
  const decided = approvals.filter((r) => r.status !== "waiting");
  const decide = (
    r: Approval,
    decision: string,
    label: string,
    variant?: "secondary",
  ) => (
    <FieldsForm
      key={decision}
      action={decideAction}
      hidden={{ id: r.id, decision }}
      fields={[]}
      submitLabel={label}
      pendingLabel={a.working}
      variant={variant}
    />
  );
  const note: Field = {
    name: "note",
    label: a.note,
    maxLength: 200,
    required: true,
  };
  const amount: Field = {
    name: "amount",
    label: f.amount,
    maxLength: 15,
    required: true,
  };
  const forms: [PartnerApprovalAction, Field[], string?][] = [
    [
      "reversal",
      [
        {
          name: "number",
          label: a.number,
          hint: a.numberHint,
          maxLength: 14,
          required: true,
        },
        note,
      ],
    ],
    [
      "profit_share",
      b.unshared < 0 ? [note] : [amount, note],
      fill(b.unshared < 0 ? a.lossHint : a.profitHint, {
        amount: money(Math.abs(b.unshared)),
      }),
    ],
    [
      "distribution",
      [
        {
          name: "partner",
          label: a.partner,
          type: "select",
          required: true,
          options: [
            { value: "", label: m.choose },
            ...b.partners.map((p) => ({
              value: p.id,
              label: `${p.name} (${money(p.current)})`,
            })),
          ],
        },
        amount,
        methodField,
        { name: "reference", label: f.reference, maxLength: 100 },
        note,
      ],
      a.payHint,
    ],
    [
      "decision",
      [
        {
          name: "note",
          label: a.decisionNote,
          type: "textarea",
          maxLength: 1000,
          required: true,
        },
      ],
      a.decisionHint,
    ],
  ];
  return (
    <FinancePage partner={partner} title={f.nav.approvals} intro={a.intro}>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{a.waiting}</h2>
        {waiting.length ? (
          <ul className="flex flex-col gap-3">
            {waiting.map((r) => (
              <li
                key={r.id}
                className="flex max-w-3xl flex-col gap-2 rounded-control border border-line p-4 bg-surface"
              >
                <p className="font-semibold">{a.actions[r.action]}</p>
                <p className="break-words whitespace-pre-line">{what(r)}</p>
                {r.action === "decision" ? null : (
                  <p className="break-words">{r.note}</p>
                )}
                <p className="text-sm text-ink-muted">
                  {fill(a.asked, {
                    name: r.requestedByName,
                    day: indiaTime(r.createdAt),
                  })}
                </p>
                {r.requestedBy === partner.partnerId ? (
                  <>
                    <p>{a.otherDecides}</p>
                    <div className="flex">
                      {decide(r, "withdrawn", a.withdraw, "secondary")}
                    </div>
                  </>
                ) : (
                  <div className="flex flex-wrap gap-4">
                    {decide(r, "approved", a.approve)}
                    {decide(r, "refused", a.refuse, "secondary")}
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>{a.noWaiting}</p>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{a.ask}</h2>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {forms.map(([action, fields, hint]) => (
            <details
              key={action}
              className="rounded-card border border-line bg-surface p-card shadow-card"
            >
              <summary className="min-h-11 cursor-pointer py-2 font-semibold">
                {a.actions[action]}
              </summary>
              {hint ? <p className="pb-3 text-ink-muted">{hint}</p> : null}
              <FieldsForm
                action={proposeAction}
                hidden={{ ask: action }}
                fields={fields}
                submitLabel={a.ask}
                pendingLabel={a.asking}
              />
            </details>
          ))}
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{a.decided}</h2>
        <Table
          caption={a.decided}
          headers={[f.typeShort, a.what, a.note, a.result]}
          emptyTitle={a.noDecided}
          rows={decided.map((r) => [
            a.actions[r.action],
            what(r),
            r.action === "decision" ? m.none : r.note,
            fill(a.decidedBy, {
              status: a.statuses[r.status],
              name: r.decidedByName ?? "",
              day: r.decidedAt ? indiaTime(r.decidedAt) : "",
            }),
          ])}
        />
      </section>
    </FinancePage>
  );
}
