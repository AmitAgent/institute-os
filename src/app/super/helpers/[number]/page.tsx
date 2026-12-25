import Link from "next/link";
import { notFound } from "next/navigation";
import { FieldsForm } from "@/components/super/fields";
import { HelperContact } from "@/components/super/helper-contact";
import { helperFields } from "@/components/super/helper-fields";
import { SuperHeader } from "@/components/super/super-header";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { addDays, addMonths } from "@/modules/maintenance";
import { formatDay } from "@/modules/finance/format";
import { formatPaise } from "@/modules/finance/money";
import {
  getHelperPage,
  HelperNotFoundError,
} from "@/modules/super-admin/helpers";
import { providerToday } from "@/modules/super-admin/input";
import { requireProvider } from "@/modules/super-admin/session";
import {
  cancelPaymentAction,
  payHelperAction,
  saveHelperAction,
} from "../actions";

const m = messages.superAdmin;
const h = m.helpers;
const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");
const what = (kind: keyof typeof h.dueKinds, start: string | null) =>
  start
    ? `${h.dueKinds[kind]}: ${formatDay(start)} – ${formatDay(addDays(addMonths(start, 1), -1))}`
    : h.dueKinds[kind];

export default async function HelperPage({
  params,
}: {
  params: Promise<{ number: string }>;
}) {
  const provider = await requireProvider();
  const { number } = await params;
  if (!/^\d{1,6}$/.test(number)) notFound();
  const page = await getHelperPage(Number(number)).catch((error: unknown) => {
    if (error instanceof HelperNotFoundError) notFound();
    throw error;
  });
  const { helper, links, dues, payments, work } = page;
  const today = providerToday();
  const active = payments.filter((p) => !p.cancelNote);
  const section = "flex flex-col gap-3 rounded-lg border border-slate-300 p-4";
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-6">
        <Link
          href="/super/helpers"
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {h.title}
        </Link>
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold">{helper.name}</h1>
          <p className="text-slate-700">
            {h.id}: #{helper.number} · {helper.language} ·{" "}
            {helper.leftOn
              ? h.left.replace("{day}", formatDay(helper.leftOn))
              : h.active}
          </p>
          <HelperContact helper={helper} />
          <p>
            {fill(h.work, {
              hours: `${Math.floor(work.minutes / 60)} h ${work.minutes % 60} min`,
              km: String(work.km),
              paid: formatPaise(work.paidPaise),
            })}
          </p>
        </div>
        {page.reviewDue ? <Alert variant="warning">{h.reviewDue}</Alert> : null}
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{h.institutes}</h2>
          <Table
            caption={h.institutes}
            headers={[m.col.institute, m.helper.from, m.helper.until]}
            emptyTitle={h.noInstitutes}
            rows={links.map((l) => [
              <Link
                key="slug"
                href={`/super/institutes/${l.instituteSlug}`}
                className="inline-flex min-h-11 items-center underline"
              >
                {l.instituteSlug}
              </Link>,
              formatDay(l.fromOn),
              l.untilOn ? formatDay(l.untilOn) : m.helper.now,
            ])}
          />
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{h.due}</h2>
          {page.unreachable.length ? (
            <Alert variant="warning">
              {h.unreachable.replace("{names}", page.unreachable.join(", "))}
            </Alert>
          ) : null}
          {dues.length ? (
            <ul className="grid gap-4 lg:grid-cols-2">
              {dues.map((d) => (
                <li
                  key={`${d.instituteSlug} ${d.kind} ${d.periodStart}`}
                  className={section}
                >
                  <h3 className="font-semibold">
                    {formatPaise(d.amountPaise)} · {d.instituteSlug}
                  </h3>
                  <p>{what(d.kind, d.periodStart)}</p>
                  <FieldsForm
                    action={payHelperAction}
                    hidden={{
                      number: String(helper.number),
                      slug: d.instituteSlug,
                      kind: d.kind,
                      periodStart: d.periodStart ?? "",
                      amountPaise: String(d.amountPaise),
                    }}
                    fields={[
                      {
                        name: "paidOn",
                        label: h.paidOn,
                        type: "date",
                        required: true,
                        saved: today,
                      },
                      {
                        name: "reference",
                        label: h.reference,
                        maxLength: 100,
                        required: true,
                      },
                    ]}
                    submitLabel={h.pay}
                    pendingLabel={h.paying}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p>{h.noDue}</p>
          )}
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{h.payments}</h2>
          <Table
            caption={h.payments}
            headers={[
              h.paidOn,
              m.col.institute,
              h.forWhat,
              h.amount,
              h.reference,
              m.col.note,
            ]}
            emptyTitle={h.noPayments}
            rows={payments.map((p) => [
              formatDay(p.paidOn),
              p.instituteSlug,
              what(p.kind, p.periodStart),
              formatPaise(p.amountPaise),
              p.reference,
              p.cancelNote
                ? fill(m.cancelledNote, { note: p.cancelNote })
                : m.none,
            ])}
          />
        </section>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className={section}>
            <h2 className="text-xl font-semibold">{h.edit}</h2>
            <p className="text-slate-700">
              {h.review.replace("{day}", formatDay(helper.ratesReviewedOn))}{" "}
              {h.ratesNote}
            </p>
            <FieldsForm
              action={saveHelperAction}
              hidden={{ number: String(helper.number) }}
              fields={[
                ...helperFields(helper),
                { name: "reviewed", label: h.reviewed, type: "checkbox" },
                {
                  name: "leftOn",
                  label: h.leftOn,
                  hint: h.leftHint,
                  type: "date",
                  saved: helper.leftOn ?? "",
                },
              ]}
              submitLabel={m.save}
              pendingLabel={m.saving}
            />
          </section>
          {active.length ? (
            <section className={section}>
              <h2 className="text-xl font-semibold">{h.cancel}</h2>
              <p className="text-slate-700">{h.cancelIntro}</p>
              <FieldsForm
                key={active.length}
                action={cancelPaymentAction}
                hidden={{ number: String(helper.number) }}
                fields={[
                  {
                    name: "paymentId",
                    label: h.payment,
                    type: "select",
                    required: true,
                    options: [
                      { value: "", label: m.choose },
                      ...active.map((p) => ({
                        value: p.id,
                        label: `${formatDay(p.paidOn)} · ${formatPaise(p.amountPaise)} · ${p.instituteSlug}`,
                      })),
                    ],
                  },
                  {
                    name: "note",
                    label: h.cancelNote,
                    maxLength: 300,
                    required: true,
                  },
                ]}
                submitLabel={h.cancelSubmit}
                pendingLabel={h.paying}
                variant="danger"
              />
            </section>
          ) : null}
        </div>
      </main>
    </>
  );
}
