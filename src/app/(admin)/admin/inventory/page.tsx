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
const field = "min-h-11 rounded-md border border-slate-400 px-2";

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
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <Link
        href={low === "1" ? "/admin/inventory" : "/admin/inventory?low=1"}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {low === "1" ? m.all : m.lowOnly}
      </Link>
      {items.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left">
            <thead>
              <tr>
                <th scope="col" className="p-2">
                  {m.name}
                </th>
                <th scope="col" className="p-2">
                  {m.branch}
                </th>
                <th scope="col" className="p-2">
                  {m.category}
                </th>
                <th scope="col" className="p-2">
                  {m.quantity}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className="border-t border-slate-200">
                  <td className="p-2">
                    <Link
                      href={`/admin/inventory/${i.id}`}
                      className="inline-flex min-h-11 items-center underline"
                    >
                      {i.name}
                    </Link>
                  </td>
                  <td className="p-2">{i.branchName}</td>
                  <td className="p-2">{i.category}</td>
                  <td className="p-2">
                    {i.quantity} {i.unit}
                    {i.low ? (
                      <span className="ml-2 font-semibold text-red-800">
                        {m.low}
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {manage && branches.length ? (
        <form
          action={createItemAction}
          className="flex flex-col gap-3 rounded-md border border-slate-300 p-4"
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
            className="min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium"
          >
            {m.add}
          </button>
        </form>
      ) : null}
    </div>
  );
}
