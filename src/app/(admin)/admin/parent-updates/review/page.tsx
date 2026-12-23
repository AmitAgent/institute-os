import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { parentUpdateReview } from "@/modules/education/parent-updates";
import { requirePermission } from "@/modules/identity-access/context";
import { institutionToday } from "@/modules/staff";

export const dynamic = "force-dynamic";

const m = messages.parentUpdates;

/** The monthly review of parent updates (Phase 73): consent, access, delivery and frequency. Counts only. */
export default async function ParentUpdateReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const access = await requirePermission("parent_updates.manage");
  const db = getDb();
  const { month: asked } = await searchParams;
  const month =
    asked ?? (await institutionToday(db, access.tenantId)).slice(0, 7);
  const review = await parentUpdateReview(db, access, month);
  if (!review) return <Alert variant="info">{m.off}</Alert>;
  type TypeRow = NonNullable<typeof review>["types"][number];
  const rows: [string, (t: TypeRow) => string][] = [
    [m.confirmedCount, (t) => String(t.confirmed)],
    [m.withdrawnCount, (t) => String(t.withdrawn)],
    [m.queuedCount, (t) => String(t.queued)],
    [
      m.skippedCount,
      (t) =>
        Object.entries(t.skipped)
          .map(([k, n]) => `${m.skipReasons[k] ?? k}: ${n}`)
          .join(", ") || "0",
    ],
    [m.deliveredCount, (t) => String(t.delivered)],
    [m.readCount, (t) => String(t.read)],
    [m.failedCount, (t) => String(t.failed)],
    [m.optedOutCount, (t) => String(t.optedOut)],
  ];
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link
        href="/admin/parent-updates"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.title}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.reviewTitle}</h1>
        <p className="text-slate-700">{m.reviewIntro}</p>
      </div>
      <form className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          {m.month}
          <input
            type="month"
            name="month"
            defaultValue={review.month}
            className="min-h-11 rounded-md border border-slate-400 px-2"
          />
        </label>
        <button
          type="submit"
          className="min-h-11 rounded-md border border-slate-500 px-4 font-medium"
        >
          {m.show}
        </button>
      </form>
      <div className="overflow-x-auto">
        <table className="min-w-full text-left">
          <thead>
            <tr>
              <th scope="col" className="p-2" />
              {review.types.map((t) => (
                <th key={t.type} scope="col" className="p-2">
                  {m.types[t.type]} (
                  {t.enabled
                    ? `${m.on}, ${m.everyDays.replace("{days}", String(t.minDaysBetween))}`
                    : m.offShort}
                  )
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, get]) => (
              <tr key={label} className="border-t border-slate-200">
                <th scope="row" className="p-2 font-medium">
                  {label}
                </th>
                {review.types.map((t) => (
                  <td key={t.type} className="p-2">
                    {get(t)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <dt className="font-medium">{m.linked}</dt>
        <dd>{review.guardians.linked}</dd>
        <dt className="font-medium">{m.consent}</dt>
        <dd>{review.guardians.consent}</dd>
        <dt className="font-medium">{m.verified}</dt>
        <dd>{review.guardians.verified}</dd>
        <dt className="font-medium">{m.most}</dt>
        <dd>{review.mostToOneGuardian}</dd>
      </dl>
    </div>
  );
}
