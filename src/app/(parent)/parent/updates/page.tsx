import { cn } from "@/lib/cn";
import { Card, cardClass } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myParentUpdates, PARENT_UPDATE_TYPES } from "@/modules/parent-portal";
import { setOptOutAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.parentUpdates;

/** Updates from teachers about this guardian's own children, and stopping a type (Phase 73, ADR-0078). */
export default async function ParentUpdatesPortalPage() {
  const access = await requirePermission("portal.parent.access");
  const mine = await myParentUpdates(getDb(), access);
  if (!mine) return <p>{m.parentOff}</p>;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.parentTitle} description={m.parentIntro} />
      <Card id="receive" title={m.receive}>
        <ul className="flex flex-col divide-y divide-line *:first:pt-0 *:last:pb-0">
          {PARENT_UPDATE_TYPES.map((type) => {
            const stopped = mine.optedOut.includes(type);
            return (
              <li
                key={type}
                className="flex flex-wrap items-center justify-between gap-3 py-2"
              >
                <span>
                  {m.types[type]}
                  {stopped ? ` · ${m.stopped}` : ""}
                </span>
                <form action={setOptOutAction}>
                  <input type="hidden" name="type" value={type} />
                  <input
                    type="hidden"
                    name="optOut"
                    value={stopped ? "no" : "yes"}
                  />
                  <Button type="submit" variant="secondary">
                    {stopped ? m.resume : m.stop}
                  </Button>
                </form>
              </li>
            );
          })}
        </ul>
      </Card>
      {mine.updates.length === 0 ? (
        <p>{m.parentNone}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {mine.updates.map((u) => (
            <li key={u.id} className={cn(cardClass, "flex flex-col gap-1")}>
              <p className="font-medium">
                <span className="text-wrap-name">{u.child}</span> ·{" "}
                {m.types[u.type]} · {u.confirmedAt.toISOString().slice(0, 10)}
              </p>
              <p className="whitespace-pre-line">{u.body}</p>
              {u.howToHelp ? (
                <p>
                  <span className="font-medium">{m.helpAtHome}</span>{" "}
                  {u.howToHelp}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
