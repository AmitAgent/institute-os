import { Fragment, type ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/organisation/action-form";
import { RechargeFields } from "@/components/super/recharge-fields";
import { SuperHeader } from "@/components/super/super-header";
import { FormField } from "@/components/ui/form-field";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { formatPaise } from "@/modules/finance/money";
import {
  getInstituteRecharges,
  InstituteNotFoundError,
} from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";
import { getInstituteDetails } from "@/modules/super-admin/details";
import { listLinks } from "@/modules/super-admin/helpers";
import { countOpenSupport } from "@/modules/super-admin/support";
import { HelperContact } from "@/components/super/helper-contact";
import { cancelRechargeAction, recordRechargeAction } from "./actions";

const m = messages.superAdmin;
const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");

export default async function InstitutePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const provider = await requireProvider();
  const { slug } = await params;
  const { tenant, view } = await getInstituteRecharges(slug).catch(
    (error: unknown) => {
      if (error instanceof InstituteNotFoundError) notFound();
      throw error;
    },
  );
  const latest = view.recharges.find((r) => r.status === "active");
  const { status } = view;
  const [details, links, openSupport] = await Promise.all([
    getInstituteDetails(tenant.slug),
    listLinks(tenant.slug),
    countOpenSupport(tenant.slug),
  ]);
  const helper = links.find((l) => l.untilOn === null)?.helper;
  const freeUntil = view.recharges.find(
    (r) => r.status === "active" && r.kind === "free",
  )?.endsOn;
  const day = (value: string | null | undefined) =>
    value ? formatDay(value) : m.none;
  const d = m.details;
  const facts: [string, ReactNode][] = [
    [d.id, tenant.id],
    [d.slug, tenant.slug],
    [d.domain, tenant.domain ?? m.none],
    [
      d.status,
      m.status[tenant.status as keyof typeof m.status] ?? tenant.status,
    ],
    [d.kind, d.kinds[details.kind]],
    [d.contactName, details.contactName ?? m.none],
    [
      d.contactPhone,
      details.contactPhone ? (
        <a
          key="tel"
          className="underline"
          href={`tel:+${details.contactPhone}`}
        >
          +{details.contactPhone}
        </a>
      ) : (
        m.none
      ),
    ],
    [d.address, details.address ?? m.none],
    [d.joinedOn, day(details.joinedOn)],
    [
      d.setupFee,
      details.setupFeePaise === null
        ? m.none
        : `${formatPaise(details.setupFeePaise)} · ${d.setupPaidOn}: ${day(details.setupPaidOn)}`,
    ],
    [d.monthly, formatPaise(view.feePaise)],
    [d.paidTill, day(status.validUntil)],
    [d.freeUntil, day(freeUntil)],
    [d.trainingDoneOn, day(details.trainingDoneOn)],
    [d.notes, details.notes ?? m.none],
  ];
  const section = "flex flex-col gap-3 rounded-lg border border-slate-300 p-4";
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-6">
        <div>
          <Link
            href="/super"
            className="inline-flex min-h-11 items-center underline"
          >
            {m.back}
          </Link>
          <h1 className="text-2xl font-semibold">{tenant.name}</h1>
          <p className="text-slate-700">
            {status.validUntil
              ? `${m.col.paidTill}: ${formatDay(status.validUntil)} · ${messages.maintenance.state[status.state]}`
              : m.neverPaid}
          </p>
          <Link
            href={`/super/institutes/${tenant.slug}/branding`}
            className="inline-flex min-h-11 items-center underline"
          >
            {m.branding.open}
          </Link>
          <br />
          <Link
            href={`/super/institutes/${tenant.slug}/website`}
            className="inline-flex min-h-11 items-center underline"
          >
            {m.website.open}
          </Link>
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className={section}>
            <h2 className="text-xl font-semibold">{d.title}</h2>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
              {facts.map(([label, value]) => (
                <Fragment key={label}>
                  <dt className="text-sm text-slate-700">{label}</dt>
                  <dd className="mb-2 break-words whitespace-pre-line sm:mb-0">
                    {value}
                  </dd>
                </Fragment>
              ))}
            </dl>
            <Link
              href={`/super/institutes/${tenant.slug}/details`}
              className="inline-flex min-h-11 items-center underline"
            >
              {d.open}
            </Link>
          </section>
          <section className={section}>
            <h2 className="text-xl font-semibold">{m.helper.current}</h2>
            {helper ? (
              <HelperContact helper={helper} />
            ) : (
              <p>{m.helper.none}</p>
            )}
            <Link
              href={`/super/institutes/${tenant.slug}/helper`}
              className="inline-flex min-h-11 items-center underline"
            >
              {m.helper.open}
            </Link>
            <Link
              href="/super/support"
              className="inline-flex min-h-11 items-center underline"
            >
              {fill(m.support.openCount, { count: String(openSupport) })}
            </Link>
          </section>
        </div>
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{m.recharges}</h2>
          <Table
            caption={m.recharges}
            headers={[
              m.col.period,
              m.col.months,
              m.col.amount,
              m.col.paidOn,
              m.col.reference,
              m.col.note,
            ]}
            emptyTitle={m.noRecharges}
            rows={view.recharges.map((r) => [
              `${formatDay(r.startsOn)} – ${formatDay(r.endsOn)}`,
              r.months,
              r.kind === "free" ? m.free : formatPaise(r.amountPaise),
              r.paidOn ? formatDay(r.paidOn) : "—",
              r.reference ?? "—",
              r.status === "cancelled"
                ? fill(m.cancelledNote, { note: r.cancelNote ?? "" })
                : (r.note ?? "—"),
            ])}
          />
        </section>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className={section}>
            <h2 className="text-xl font-semibold">{m.record.title}</h2>
            <p className="text-slate-700">
              {fill(m.record.price, { price: formatPaise(view.feePaise) })}
            </p>
            <ActionForm
              action={recordRechargeAction}
              submitLabel={m.record.submit}
              pendingLabel={m.record.pending}
            >
              <input type="hidden" name="slug" value={tenant.slug} />
              <input
                type="hidden"
                name="validUntil"
                value={status.validUntil ?? ""}
              />
              <RechargeFields />
            </ActionForm>
          </section>
          {latest ? (
            <section className={section}>
              <h2 className="text-xl font-semibold">{m.cancel.title}</h2>
              <p className="text-slate-700">
                {fill(m.cancel.intro, {
                  from: formatDay(latest.startsOn),
                  to: formatDay(latest.endsOn),
                })}
              </p>
              <ActionForm
                key={latest.id}
                action={cancelRechargeAction}
                submitLabel={m.cancel.submit}
                pendingLabel={m.cancel.pending}
                variant="danger"
              >
                <input type="hidden" name="slug" value={tenant.slug} />
                <input type="hidden" name="rechargeId" value={latest.id} />
                <FormField
                  label={m.cancel.note}
                  name="note"
                  maxLength={300}
                  required
                />
                <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" name="confirm" value="yes" required />
                  {m.cancel.confirm}
                </label>
              </ActionForm>
            </section>
          ) : null}
        </div>
      </main>
    </>
  );
}
