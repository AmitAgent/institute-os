import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myChildPickups } from "@/modules/parent-portal";
import { addMyPersonAction, revokeMyPersonAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.pickups;
const field = "min-h-11 rounded-md border border-slate-400 px-2";
const button =
  "min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium";
const time = (d: Date) =>
  d.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });

/** A guardian's own child's authorised pickup people and pickup history (Phase 77). */
export default async function ChildPickupsPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const { outcome } = await searchParams;
  const data = await myChildPickups(getDb(), access, studentId);
  if (!data) notFound();
  const hidden = <input type="hidden" name="studentId" value={studentId} />;
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Link
        href={`/parent/children/${studentId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {data.child}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.familyTitle}</h1>
        <p className="text-slate-700">{m.familyIntro}</p>
      </div>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <section aria-labelledby="people" className="flex flex-col gap-2">
        <h2 id="people" className="text-xl font-semibold">
          {m.people}
        </h2>
        {data.people.length === 0 ? <p>{m.noPeople}</p> : null}
        <ul className="flex flex-col gap-3">
          {data.people.map((p) => (
            <li key={p.id} className="flex flex-col gap-1">
              <span
                className={
                  p.revoked || p.expired ? "text-slate-600 line-through" : ""
                }
              >
                {p.fullName} · {p.relationship} · {p.phone}
              </span>
              <span className="text-sm">
                {p.revoked
                  ? m.revoked
                  : p.expired
                    ? m.expired
                    : p.validUntil
                      ? m.validUntil.replace("{date}", p.validUntil)
                      : ""}
              </span>
              {!p.revoked ? (
                <form action={revokeMyPersonAction}>
                  {hidden}
                  <input type="hidden" name="personId" value={p.id} />
                  <button type="submit" className={button}>
                    {m.revoke}
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
      <form
        action={addMyPersonAction}
        className="flex flex-col gap-3 rounded-md border border-slate-300 p-4"
      >
        {hidden}
        <h2 className="text-lg font-semibold">{m.addTitle}</h2>
        <label className="flex flex-col gap-1">
          {m.fullName}
          <input name="fullName" required maxLength={120} className={field} />
        </label>
        <label className="flex flex-col gap-1">
          {m.relationship}
          <input
            name="relationship"
            required
            maxLength={60}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          {m.mobile}
          <input
            name="phone"
            type="tel"
            inputMode="tel"
            required
            maxLength={20}
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          {m.validUntilLabel}
          <input name="validUntil" type="date" className={field} />
        </label>
        <button type="submit" className={button}>
          {m.add}
        </button>
      </form>
      <section aria-labelledby="history" className="flex flex-col gap-2">
        <h2 id="history" className="text-xl font-semibold">
          {m.historyTitle}
        </h2>
        {data.history.length === 0 ? <p>{m.historyNone}</p> : null}
        <ul className="flex flex-col gap-1">
          {data.history.map((h, i) => (
            <li key={i}>
              {time(h.at)} ·{" "}
              {m.outcomes[h.outcome].replace("{name}", h.collectorName)}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
