import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { getItem } from "@/modules/operations/inventory";
import {
  archiveItemAction,
  recordMovementAction,
  reorderLevelAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.inventory;
const field = "min-h-11 rounded-md border border-slate-400 px-2";
const button =
  "min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium";

/** One item: stock, the record form and the history of movements (Phase 76). */
export default async function InventoryItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ itemId: string }>;
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("inventory.read");
  const { itemId } = await params;
  const { outcome } = await searchParams;
  const found = await getItem(getDb(), access, itemId);
  if (!found) notFound();
  const { item, movements } = found;
  const manage = can(access, "inventory.manage") && !item.archived;
  const hidden = <input type="hidden" name="itemId" value={item.id} />;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/inventory"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.title}
      </Link>
      <h1 className="text-2xl font-semibold">{item.name}</h1>
      <p>
        {item.branchName}
        {item.category ? ` · ${item.category}` : ""} · {m.quantity}:{" "}
        {item.quantity} {item.unit}
        {item.low ? (
          <span className="ml-2 font-semibold text-red-800">{m.low}</span>
        ) : null}
      </p>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      {manage ? (
        <>
          <form
            action={recordMovementAction}
            className="flex flex-col gap-3 rounded-md border border-slate-300 p-4"
          >
            {hidden}
            <h2 className="text-lg font-semibold">{m.movementTitle}</h2>
            <label className="flex flex-col gap-1">
              {m.kind}
              <select name="kind" required className={field}>
                {(["received", "issued", "adjusted"] as const).map((k) => (
                  <option key={k} value={k}>
                    {m.kinds[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              {m.howMany}
              <input type="number" name="quantity" required className={field} />
            </label>
            <label className="flex flex-col gap-1">
              {m.issuedTo}
              <input name="issuedTo" maxLength={120} className={field} />
            </label>
            <label className="flex flex-col gap-1">
              {m.reason}
              <input name="reason" maxLength={300} className={field} />
            </label>
            <button type="submit" className={button}>
              {m.record}
            </button>
          </form>
          <form
            action={reorderLevelAction}
            className="flex flex-wrap items-end gap-3"
          >
            {hidden}
            <label className="flex flex-col gap-1">
              {m.reorderLevel}
              <input
                type="number"
                name="reorderLevel"
                min={0}
                defaultValue={item.reorderLevel}
                className={field}
              />
            </label>
            <button type="submit" className={button}>
              {m.saveLevel}
            </button>
          </form>
          <form action={archiveItemAction}>
            {hidden}
            <button type="submit" className={button}>
              {m.archive}
            </button>
          </form>
        </>
      ) : null}
      <section aria-labelledby="history" className="flex flex-col gap-2">
        <h2 id="history" className="text-xl font-semibold">
          {m.historyTitle}
        </h2>
        {movements.length === 0 ? (
          <p>{m.historyNone}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {movements.map((mv, i) => (
              <li key={i}>
                {mv.at.toISOString().slice(0, 10)} · {m.kinds[mv.kind]} ·{" "}
                {mv.change > 0 ? `+${mv.change}` : mv.change}
                {mv.issuedTo ? ` · ${mv.issuedTo}` : ""}
                {mv.reason ? ` · ${mv.reason}` : ""} · {mv.by}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
