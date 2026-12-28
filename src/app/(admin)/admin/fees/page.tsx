import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { FeeHeadForm } from "@/components/finance/fee-forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listPairOptions } from "@/modules/academics-school";
import {
  describeAppliesTo,
  describeSchedule,
  formatPaise,
  listFeeHeads,
  listFeeStructures,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { createFeeHeadAction } from "./actions";
import { ConcessionTypeForm } from "@/components/finance/concession-forms";
import { ReasonButtonForm } from "@/components/finance/money-forms";
import {
  archiveConcessionTypeAction,
  createConcessionTypeAction,
} from "./concession-actions";
import { listConcessionTypes } from "@/modules/finance";

const m = messages.fees;

type SearchParams = Promise<{ pair?: string; archived?: string }>;

export default async function FeesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await requirePermission("fees.read");
  const params = await searchParams;
  const archived = params.archived === "1";
  const pair =
    typeof params.pair === "string" && params.pair ? params.pair : undefined;
  const db = getDb();
  const canConfigure = can(access, "fees.configure");
  const canConfigureHeads = canConfigure && hasAllBranches(access);
  const concessionTypes = await listConcessionTypes(db, access);
  const cm = messages.concessions;
  const [heads, structures, pairs] = await Promise.all([
    listFeeHeads(db, access, { includeArchived: archived }),
    listFeeStructures(db, access, {
      includeArchived: archived,
      ...(pair ? { branchProgramId: pair } : {}),
    }),
    can(access, "academics.read") ? listPairOptions(db, access) : [],
  ]);
  const toggle = new URLSearchParams();
  if (pair) toggle.set("pair", pair);
  if (!archived) toggle.set("archived", "1");
  const toggleHref = toggle.toString()
    ? `/admin/fees?${toggle}`
    : "/admin/fees";

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={m.title} description={m.intro} />
      <nav aria-label={m.title} className="flex flex-wrap gap-4">
        <Link
          href="/admin/fees/invoices"
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {m.invoicesLink}
        </Link>
        <Link
          href="/admin/fees/bills"
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {messages.monthlyBills.link}
        </Link>
        <Link
          href="/admin/fees/payments"
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {m.paymentsLink}
        </Link>
        <Link
          href="/admin/fees/reports"
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {m.reportsLink}
        </Link>
        <Link
          href="/admin/fees/refunds"
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {messages.moneyOut.refundsHeading}
        </Link>
        <Link
          href="/admin/fees/online"
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {messages.onlineAdmin.link}
        </Link>
        {can(access, "expenses.read") ? (
          <>
            <Link
              href="/admin/fees/expenses"
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {messages.moneyOut.expensesTitle}
            </Link>
            <Link
              href="/admin/fees/cashbook"
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {messages.moneyOut.cashbookTitle}
            </Link>
          </>
        ) : null}
      </nav>
      {!canConfigure ? <Alert variant="info">{m.readOnlyNote}</Alert> : null}
      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}

      <section
        aria-labelledby="concession-types-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="concession-types-heading" className="text-lg font-semibold">
          {cm.typesHeading}
        </h2>
        <p className="text-ink-muted">{cm.typesIntro}</p>
        <ul className="flex flex-col gap-2">
          {concessionTypes.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3">
              <span>
                {t.name} ({cm.categories[t.category]})
              </span>
              {canConfigure ? (
                <ReasonButtonForm
                  action={archiveConcessionTypeAction}
                  hidden={{ typeId: t.id }}
                  label={cm.archiveType}
                />
              ) : null}
            </li>
          ))}
        </ul>
        {canConfigure ? (
          <ConcessionTypeForm action={createConcessionTypeAction} />
        ) : null}
      </section>

      <section
        aria-labelledby="structures-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="structures-heading" className="text-lg font-semibold">
          {m.structuresHeading}
        </h2>
        <p className="text-ink-muted">{m.structuresIntro}</p>
        <div className="flex flex-wrap items-end gap-4">
          {pairs.length > 0 ? (
            <form
              method="get"
              action="/admin/fees"
              className="flex flex-wrap items-end gap-2"
            >
              {archived ? (
                <input type="hidden" name="archived" value="1" />
              ) : null}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="fee-pair"
                  className="text-sm font-medium text-ink"
                >
                  {m.filterPair}
                </label>
                <select
                  id="fee-pair"
                  name="pair"
                  defaultValue={pair ?? ""}
                  className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
                >
                  <option value="">{m.allPairs}</option>
                  {pairs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.branchName} · {p.programName}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className={buttonClass("secondary")}>
                {m.filter}
              </button>
            </form>
          ) : null}
          <Link
            href={toggleHref}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {archived ? m.hideArchived : m.showArchived}
          </Link>
          {canConfigure ? (
            <Link
              href="/admin/fees/structures/new"
              className={buttonClass("primary")}
            >
              {m.newStructure}
            </Link>
          ) : null}
        </div>
        <Table
          caption={m.structuresHeading}
          headers={[
            m.colName,
            m.colPair,
            m.colHead,
            m.colAppliesTo,
            m.colAmount,
            m.colSchedule,
            "",
          ]}
          emptyTitle={m.noStructures}
          rows={structures.map((row) => [
            <span key="n" className="font-medium">
              {row.name}
              {row.archivedAt ? (
                <span className="ml-2 text-sm font-normal text-ink-muted">
                  ({m.archivedBadge})
                </span>
              ) : null}
            </span>,
            `${row.branchName} · ${row.programName}`,
            row.feeHeadName,
            describeAppliesTo(row),
            <span key="a" className="num whitespace-nowrap">
              {formatPaise(row.amountPaise)}
            </span>,
            describeSchedule(row.scheduleKind, row.intervalMonths, row.dueDay),
            <Link
              key="o"
              href={`/admin/fees/structures/${row.id}`}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.open}
              <span className="sr-only"> {row.name}</span>
            </Link>,
          ])}
        />
      </section>

      <section
        aria-labelledby="heads-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="heads-heading" className="text-lg font-semibold">
          {m.headsHeading}
        </h2>
        <p className="text-ink-muted">{m.headsIntro}</p>
        <Table
          caption={m.headsHeading}
          headers={[m.colName, ""]}
          emptyTitle={m.noHeads}
          rows={heads.map((head) => [
            <span
              key="n"
              className="flex flex-wrap items-center gap-2 font-medium"
            >
              {head.name}
              <StatusBadge archived={head.archivedAt !== null} />
            </span>,
            <Link
              key="o"
              href={`/admin/fees/heads/${head.id}`}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.open}
              <span className="sr-only"> {head.name}</span>
            </Link>,
          ])}
        />
        {canConfigureHeads ? (
          <FeeHeadForm action={createFeeHeadAction} />
        ) : null}
      </section>
    </div>
  );
}
