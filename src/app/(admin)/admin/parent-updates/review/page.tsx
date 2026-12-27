import { DataTable } from "@/components/ui/table";
import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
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
      <PageHeader
        back={{ href: "/admin/parent-updates", label: m.title }}
        title={m.reviewTitle}
        description={m.reviewIntro}
      />
      <form className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          {m.month}
          <input
            type="month"
            name="month"
            defaultValue={review.month}
            className="min-h-11 rounded-control border border-line-strong px-2 bg-surface"
          />
        </label>
        <button type="submit" className={buttonClass("secondary")}>
          {m.show}
        </button>
      </form>
      <DataTable
        caption={m.title}
        headers={[
          "",
          ...review.types.map(
            (t) =>
              `${m.types[t.type]} (${
                t.enabled
                  ? `${m.on}, ${fill(m.everyDays, { days: t.minDaysBetween })}`
                  : m.offShort
              })`,
          ),
        ]}
        rows={rows.map(([label, get]) => [
          label,
          ...review.types.map((t) => get(t)),
        ])}
      />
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
