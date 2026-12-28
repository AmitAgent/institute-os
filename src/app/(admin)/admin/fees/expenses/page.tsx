import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import {
  CategoryForm,
  ExpenseForm,
  ReasonButtonForm,
} from "@/components/finance/money-forms";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatDay,
  formatPaise,
  listExpenseBranches,
  listExpenseCategories,
  listExpenses,
  parseDayRange,
  ReportRangeError,
  reportToday,
  type DayRange,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  archiveCategoryAction,
  createCategoryAction,
  recordExpenseAction,
  voidExpenseAction,
} from "../money-actions";

export const dynamic = "force-dynamic";

const m = messages.moneyOut;

/** Expenses (Phase 42): the period's list, the form with a bill, categories. */
export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const access = await requirePermission("expenses.read");
  const q = await searchParams;
  const db = getDb();
  const today = await reportToday(db, access);
  let range: DayRange;
  let rangeError: string | null = null;
  try {
    range = parseDayRange(q, today, 366);
  } catch (error) {
    if (!(error instanceof ReportRangeError)) throw error;
    rangeError = error.message;
    range = parseDayRange({}, today, 366);
  }
  const [expenses, categories, branches] = await Promise.all([
    listExpenses(db, access, range),
    listExpenseCategories(db, access),
    listExpenseBranches(db, access),
  ]);
  const record = can(access, "expenses.record");
  const manage = can(access, "expenses.manage");
  const total = expenses
    .filter((e) => !e.voided)
    .reduce((s, e) => s + e.amountPaise, 0);
  const query = `from=${range.from}&to=${range.to}`;
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/fees", label: messages.fees.title }}
        title={m.expensesTitle}
        description={m.expensesIntro}
      />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {m.from}
          <input
            type="date"
            name="from"
            defaultValue={range.from}
            className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {m.to}
          <input
            type="date"
            name="to"
            defaultValue={range.to}
            className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
          />
        </label>
        <button type="submit" className={buttonClass("primary")}>
          {m.show}
        </button>
        {can(access, "fees.export") ? (
          <a
            href={`/admin/fees/export?report=expenses&${query}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.export}
          </a>
        ) : null}
      </form>
      {rangeError ? <Alert variant="error">{rangeError}</Alert> : null}
      {!can(access, "salary.read") ? (
        <Alert variant="info">{messages.salary.leftOutNote}</Alert>
      ) : null}
      <p className="font-medium">
        {m.total}: <span className="num">{formatPaise(total)}</span>
      </p>
      {expenses.length === 0 ? (
        <EmptyState title={m.noExpenses} body="" />
      ) : (
        <ul className="flex flex-col gap-3">
          {expenses.map((e) => (
            <li
              key={e.id}
              className="flex flex-col gap-1 rounded-control border border-line p-3 bg-surface"
            >
              <p className="flex flex-wrap items-center gap-2">
                <span
                  className={e.voided ? "num line-through" : "num font-medium"}
                >
                  {formatPaise(e.amountPaise)}
                </span>
                <span>
                  · {e.categoryName} · {m.methods[e.method]} ·{" "}
                  {formatDay(e.paidOn)} · {e.branchName}
                </span>
                {e.voided ? (
                  <span className="inline-block rounded-badge border border-line-strong bg-sunken px-2 py-0.5 text-xs font-medium text-ink">
                    {m.voided}
                  </span>
                ) : null}
              </p>
              <p className="text-sm text-ink-muted">
                {m.paidBy}: {e.paidBy}
                {e.payee ? ` · ${m.payee}: ${e.payee}` : ""}
                {e.reference ? ` · ${e.reference}` : ""}
                {e.note ? ` · ${e.note}` : ""} · {e.recordedByName}
              </p>
              {e.voided ? (
                <p className="text-sm text-ink-muted">
                  {m.voided}: {e.voided.byName} — {e.voided.reason}
                </p>
              ) : null}
              <div className="flex flex-wrap items-end gap-3">
                {e.hasBill ? (
                  <a
                    href={`/admin/fees/expenses/${e.id}/bill`}
                    className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                  >
                    {m.viewBill}
                  </a>
                ) : null}
                {e.salary && !e.voided ? (
                  <Link
                    href="/admin/salary/pay"
                    className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                  >
                    {messages.salary.voidOnSalary}
                  </Link>
                ) : null}
                {manage && !e.voided && !e.salary ? (
                  <ReasonButtonForm
                    action={voidExpenseAction}
                    hidden={{ expenseId: e.id }}
                    label={m.voidExpense}
                    withReason
                    variant="danger"
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {record ? (
        <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{m.newExpense}</h2>
          {categories.length === 0 ? (
            <p>{m.noCategories}</p>
          ) : (
            <ExpenseForm
              action={recordExpenseAction}
              idempotencyKey={randomUUID()}
              branches={branches.map((b) => ({ value: b.id, label: b.name }))}
              categories={categories.map((c) => ({
                value: c.id,
                label: c.name,
              }))}
              today={today}
            />
          )}
        </section>
      ) : null}
      <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
        <h2 className="text-lg font-semibold">{m.categories}</h2>
        <ul className="flex flex-col gap-2">
          {categories.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3">
              <span>{c.name}</span>
              {manage ? (
                <ReasonButtonForm
                  action={archiveCategoryAction}
                  hidden={{ categoryId: c.id }}
                  label={m.archiveCategory}
                />
              ) : null}
            </li>
          ))}
        </ul>
        {manage ? <CategoryForm action={createCategoryAction} /> : null}
      </section>
    </div>
  );
}
