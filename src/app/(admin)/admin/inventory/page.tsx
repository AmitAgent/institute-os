import { DataTable } from "@/components/ui/table";
import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { branchChoices, listItems } from "@/modules/operations/inventory";
import { createItemAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.inventory;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";

/** Inventory per branch (Phase 76, ADR-0081). */
export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ low?: string; outcome?: string }>;
}) {
  const access = await requirePermission("inventory.read");
  const db = getDb();
  const { low, outcome } = await searchParams;
  const items = await listItems(db, access, { lowOnly: low === "1" });
  if (items === null) return <Alert variant="info">{m.off}</Alert>;
  const manage = can(access, "inventory.manage");
  const branches = manage ? await branchChoices(db, access) : [];
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <PageHeader title={m.title} description={m.intro} />
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <Link
        href={low === "1" ? "/admin/inventory" : "/admin/inventory?low=1"}
        className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
      >
        {low === "1" ? m.all : m.lowOnly}
      </Link>
      {items.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        <DataTable
          caption={m.title}
          headers={[m.name, m.branch, m.category, m.quantity]}
          rows={items.map((i) => [
            <Link
              key="c"
              href={`/admin/inventory/${i.id}`}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {i.name}
            </Link>,
            i.branchName,
            i.category,
            <span key="c">
              {i.quantity} {i.unit}
              {i.low ? (
                <span className="ml-2 font-semibold text-danger">{m.low}</span>
              ) : null}
            </span>,
          ])}
        />
      )}
      {manage && branches.length ? (
        <form
          action={createItemAction}
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 className="text-lg font-semibold">{m.addTitle}</h2>
          <label className="flex flex-col gap-1">
            {m.branch}
            <select name="branchId" required className={field}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {m.name}
            <input name="name" required maxLength={120} className={field} />
          </label>
          <label className="flex flex-col gap-1">
            {m.category}
            <input name="category" maxLength={60} className={field} />
          </label>
          <label className="flex flex-col gap-1">
            {m.unit}
            <input
              name="unit"
              maxLength={20}
              defaultValue="pieces"
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.reorderLevel}
            <input
              type="number"
              name="reorderLevel"
              min={0}
              defaultValue={0}
              className={field}
            />
          </label>
          <button
            type="submit"
            className={buttonClass("secondary", "self-start")}
          >
            {m.add}
          </button>
        </form>
      ) : null}
    </div>
  );
}
