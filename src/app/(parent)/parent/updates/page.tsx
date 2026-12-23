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
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.parentTitle}</h1>
        <p className="text-slate-700">{m.parentIntro}</p>
      </div>
      <section aria-labelledby="receive" className="flex flex-col gap-2">
        <h2 id="receive" className="text-lg font-semibold">
          {m.receive}
        </h2>
        <ul className="flex flex-col gap-2">
          {PARENT_UPDATE_TYPES.map((type) => {
            const stopped = mine.optedOut.includes(type);
            return (
              <li key={type} className="flex flex-wrap items-center gap-3">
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
                  <button
                    type="submit"
                    className="min-h-11 rounded-md border border-slate-500 px-4 font-medium"
                  >
                    {stopped ? m.resume : m.stop}
                  </button>
                </form>
              </li>
            );
          })}
        </ul>
      </section>
      {mine.updates.length === 0 ? (
        <p>{m.parentNone}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {mine.updates.map((u) => (
            <li
              key={u.id}
              className="flex flex-col gap-1 rounded-md border border-slate-300 p-4"
            >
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
